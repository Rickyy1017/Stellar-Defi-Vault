#![cfg(test)]

extern crate std;

use soroban_sdk::{
    testutils::{Address as _, Ledger},
    Address, Env,
};

use crate::balance;
use crate::reward_accumulator::{self, ACCUMULATOR_SCALE};
use crate::vault::{BOOST_BPS_BASE, STELLAR_LEDGERS_PER_YEAR};

fn setup_env() -> (Env, Address) {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_sequence_number(1_000);
    let user = Address::generate(&env);
    (env, user)
}

/// Expected index delta for `rate_bps` over `elapsed` ledgers, using the
/// contract formula. Kept as a plain computation so the tests do not depend
/// on the same code path under test.
fn expected_delta_index(rate_bps: i128, elapsed: i128) -> i128 {
    (rate_bps * elapsed * ACCUMULATOR_SCALE) / ((BOOST_BPS_BASE as i128) * (STELLAR_LEDGERS_PER_YEAR as i128))
}

#[test]
fn test_zero_supply_index_stays_defined() {
    let (env, user) = setup_env();
    reward_accumulator::init_accumulator(&env);
    balance::set_reward_rate_bps(&env, 1_000);
    balance::set_total_shares(&env, 0);

    reward_accumulator::checkpoint_user(&env, &user);
    env.ledger().set_sequence_number(1_000 + 100);
    let index = reward_accumulator::update_global_accumulator(&env).unwrap();

    // Zero supply: the accumulator must not move and must not error.
    assert_eq!(index, 0);
    assert_eq!(reward_accumulator::get_global_reward_per_share(&env), 0);
    assert_eq!(
        reward_accumulator::compute_accumulated_reward(&env, &user, 1).unwrap(),
        0
    );
}

#[test]
fn test_zero_supply_skips_accrual_then_recovers_with_shares() {
    let (env, user) = setup_env();
    reward_accumulator::init_accumulator(&env);
    balance::set_reward_rate_bps(&env, 1_000);
    balance::set_total_shares(&env, 0);

    // Accrue a window with zero supply — index must stay at 0.
    env.ledger().set_sequence_number(1_100);
    assert_eq!(reward_accumulator::update_global_accumulator(&env).unwrap(), 0);

    // Supply arrives; accrual from here on is based only on the new window.
    balance::set_total_shares(&env, 1);
    reward_accumulator::checkpoint_user(&env, &user);
    env.ledger().set_sequence_number(1_200);
    let index = reward_accumulator::update_global_accumulator(&env).unwrap();
    let expected = expected_delta_index(1_000, 100);
    assert_eq!(index, expected);
    assert!(index > 0);
}

#[test]
fn test_total_shares_one_accrues_without_overflow() {
    let (env, user) = setup_env();
    reward_accumulator::init_accumulator(&env);
    // Max configurable rate (500% APR) against a single-share supply.
    balance::set_reward_rate_bps(&env, 50_000);
    balance::set_total_shares(&env, 1);

    reward_accumulator::checkpoint_user(&env, &user);

    // ~1 year of ledgers at the 5s target.
    let elapsed: u32 = STELLAR_LEDGERS_PER_YEAR;
    env.ledger().set_sequence_number(1_000 + elapsed);
    let index = reward_accumulator::update_global_accumulator(&env).unwrap();

    let expected = expected_delta_index(50_000, elapsed as i128);
    assert_eq!(index, expected);
    assert!(index > 0);

    // Reward for the single share is defined (no overflow, no panic).
    let reward = reward_accumulator::compute_accumulated_reward(&env, &user, 1).unwrap();
    assert_eq!(reward, index / ACCUMULATOR_SCALE);
    assert!(reward > 0);
}

#[test]
fn test_tiny_shares_index_precision_does_not_collapse() {
    // With tiny supply the per-share index is still the sole accumulator:
    // delta must remain non-zero for ordinary rates and short windows.
    for &(shares, rate_bps, elapsed) in [
        (1i128, 1_000u32, 1u32),
        (1, 1_000, 100),
        (2, 500, 10),
        (7, 2_500, 1_000),
        (1, 50_000, 1),
    ] {
        let (env, user) = setup_env();
        reward_accumulator::init_accumulator(&env);
        balance::set_reward_rate_bps(&env, rate_bps);
        balance::set_total_shares(&env, shares);
        reward_accumulator::checkpoint_user(&env, &user);

        env.ledger().set_sequence_number(1_000 + elapsed);
        let index = reward_accumulator::update_global_accumulator(&env).unwrap();

        let expected = expected_delta_index(rate_bps as i128, elapsed as i128);
        assert_eq!(index, expected, "shares={shares} rate={rate_bps} elapsed={elapsed}");
        assert!(
            index > 0,
            "index collapsed to zero for shares={shares} rate={rate_bps} elapsed={elapsed}"
        );

        let reward =
            reward_accumulator::compute_accumulated_reward(&env, &user, shares).unwrap();
        // reward = shares * index / SCALE; must never panic or go negative.
        assert!(reward >= 0);
    }
}

#[test]
fn test_index_growth_stays_bounded_over_long_horizon() {
    // 100 years at 500% APR is the headroom bound from the scaling analysis.
    let (env, _user) = setup_env();
    reward_accumulator::init_accumulator(&env);
    balance::set_reward_rate_bps(&env, 50_000);
    balance::set_total_shares(&env, 1);

    let elapsed: u32 = STELLAR_LEDGERS_PER_YEAR
        .checked_mul(100)
        .expect("horizon fits u32");
    env.ledger().set_sequence_number(1_000 + elapsed);
    let index = reward_accumulator::update_global_accumulator(&env).unwrap();

    // Analysis bound: A ≈ 500 * 1e12 = 5e14 over 100 years at 500% APR.
    let expected = expected_delta_index(50_000, elapsed as i128);
    assert_eq!(index, expected);
    assert!(index > 0);
    assert!(index <= 5 * ACCUMULATOR_SCALE * 100, "index grew past the documented bound");

    // Intermediate product used by compute_accumulated_reward must stay far
    // below i128::MAX for the documented max supply (1e18 stroops).
    let max_shares: i128 = 1_000_000_000_000_000_000;
    let product = max_shares.checked_mul(index).unwrap();
    assert!(product > 0);
    assert!(product < i128::MAX);
}

#[test]
fn test_tiny_supply_then_dilution_stays_consistent() {
    let (env, user) = setup_env();
    reward_accumulator::init_accumulator(&env);
    balance::set_reward_rate_bps(&env, 1_000);
    balance::set_total_shares(&env, 1);
    reward_accumulator::checkpoint_user(&env, &user);

    env.ledger().set_sequence_number(1_100);
    let index_small = reward_accumulator::update_global_accumulator(&env).unwrap();
    assert_eq!(index_small, expected_delta_index(1_000, 100));

    // Supply jumps to a large pool; index continues from the same series.
    balance::set_total_shares(&env, 1_000_000_000);
    env.ledger().set_sequence_number(1_200);
    let index_after = reward_accumulator::update_global_accumulator(&env).unwrap();
    assert_eq!(
        index_after,
        index_small + expected_delta_index(1_000, 100)
    );

    // The original single-share holder still owns exactly one share of the
    // pre-dilution window plus one share of the post-dilution window.
    let reward = reward_accumulator::compute_accumulated_reward(&env, &user, 1).unwrap();
    assert_eq!(reward, index_after / ACCUMULATOR_SCALE);
}
