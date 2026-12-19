#![cfg(test)]
//! Issue #995: operation-order independence property test.
//!
//! Independent user operations executed in two different orders on identical
//! starting states must leave the same share totals and per-user entitlements.
//! Floor rounding in share conversions allows a small, documented tolerance.

extern crate std;

use proptest::prelude::*;
use proptest::test_runner::FileFailurePersistence;
use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    token, Address, Env,
};

use crate::vault::{VaultContract, VaultContractClient};

const USER_COUNT: usize = 4;
const INITIAL_STAKE: i128 = 1_000_000;
const MAX_STAKE_AMOUNT: i128 = 2_000_000;
const MAX_SIMULATED_YIELD: i128 = 4_000_000;
const USER_STARTING_BALANCE: i128 = 100_000_000;

/// Share and entitlement differences allowed between two operation orders.
///
/// Each stake mints `floor(amount * total_shares / total_deposited)` and each
/// unstake redeems `floor(shares * total_deposited / total_shares)`. With four
/// generated operations, the intermediate ratio can differ by a few base units,
/// so eight base units (two per operation) is a conservative rounding bound.
const ROUNDING_TOLERANCE: i128 = 8;

#[derive(Clone, Copy, Debug)]
struct OrderDependentCase {
    name: &'static str,
    reason: &'static str,
    excluded_by: &'static str,
}

const ORDER_DEPENDENT_ALLOWLIST: &[OrderDependentCase] = &[
    OrderDependentCase {
        name: "early_bird_first_depositor_slots",
        reason: "The first N unique depositors receive boosted shares, so slot ownership depends on deposit order (#871).",
        excluded_by: "The fixture leaves the early-bird campaign unconfigured and pre-seeds every user before the generated operations.",
    },
    OrderDependentCase {
        name: "unique_depositor_cap",
        reason: "The first-come unique-depositor cap accepts only the first N addresses (#568).",
        excluded_by: "The cap is disabled (0), and every generated user is registered by the fixed opening stakes.",
    },
    OrderDependentCase {
        name: "daily_withdrawal_limit",
        reason: "A rolling per-user withdrawal cap can reject whichever withdrawal exhausts headroom first (#554).",
        excluded_by: "The daily limit is disabled (0), and the generator emits at most one operation per user.",
    },
    OrderDependentCase {
        name: "pool_or_deposit_cap",
        reason: "A global pool cap or per-user deposit cap can reject whichever operation arrives after remaining headroom is consumed (#488).",
        excluded_by: "Caps are disabled (0), and generated amounts stay within pre-funded balances and opening positions.",
    },
    OrderDependentCase {
        name: "time_based_rewards_and_management_fees",
        reason: "Rewards and management-fee shares accrue against the share supply at the ledger of the first interacting call (#868).",
        excluded_by: "All operations execute in one ledger with reward rate 0, no accrued rewards, and management fee disabled (0).",
    },
];

#[derive(Clone, Copy, Debug)]
enum Operation {
    Stake(i128),
    Unstake(i128),
}

struct Outcome {
    total_shares: i128,
    user_shares: std::vec::Vec<i128>,
    user_entitlements: std::vec::Vec<i128>,
}

fn arb_operation() -> impl Strategy<Value = Operation> {
    prop_oneof![
        (1i128..=MAX_STAKE_AMOUNT).prop_map(Operation::Stake),
        (1i128..=INITIAL_STAKE).prop_map(Operation::Unstake),
    ]
}

fn order_from_keys(keys: &[u32], expected_len: usize) -> std::vec::Vec<usize> {
    assert_eq!(keys.len(), expected_len);
    let mut order: std::vec::Vec<usize> = (0..expected_len).collect();
    order.sort_by_key(|&index| (keys[index], index));
    order
}

fn abs_diff(left: i128, right: i128) -> i128 {
    if left >= right {
        left - right
    } else {
        right - left
    }
}

fn sum_shares(shares: &[i128]) -> i128 {
    let mut total = 0i128;
    for &shares in shares {
        total += shares;
    }
    total
}

fn execute(
    env: &Env,
    admin: &Address,
    users: &[Address],
    operations: &[Operation],
    order: &[usize],
    simulated_yield: i128,
) -> Outcome {
    assert_eq!(users.len(), USER_COUNT);
    assert_eq!(operations.len(), USER_COUNT);

    let token_id = env.register_stellar_asset_contract(admin.clone());
    let token_admin = token::StellarAssetClient::new(env, &token_id);
    let vault_id = env.register_contract(None, VaultContract);
    let vault = VaultContractClient::new(env, &vault_id);
    vault.initialize(admin, &token_id, &0_u32, &None, &None);

    for user in users.iter() {
        token_admin.mint(user, &USER_STARTING_BALANCE);
    }
    for user in users.iter() {
        vault.stake(user, &INITIAL_STAKE);
    }

    let opening_deposited = INITIAL_STAKE * USER_COUNT as i128 + simulated_yield;
    if simulated_yield > 0 {
        token_admin.mint(&vault_id, &simulated_yield);
    }
    env.as_contract(&vault_id, || {
        crate::balance::set_total_deposited(env, opening_deposited);
    });

    for &operation_index in order {
        match operations[operation_index] {
            Operation::Stake(amount) => {
                let _ = vault.stake(&users[operation_index], &amount);
            }
            Operation::Unstake(shares) => {
                let _ = vault.unstake(&users[operation_index], &shares);
            }
        }
    }

    let (total_shares, _) = vault.vault_state();
    let mut user_shares = std::vec::Vec::with_capacity(USER_COUNT);
    let mut user_entitlements = std::vec::Vec::with_capacity(USER_COUNT);
    for user in users.iter() {
        let shares = vault.shares_of(user);
        user_shares.push(shares);
        user_entitlements.push(vault.preview_redeem(&shares));
    }

    Outcome {
        total_shares,
        user_shares,
        user_entitlements,
    }
}

#[test]
fn order_dependent_allowlist_entries_have_reasons() {
    assert!(!ORDER_DEPENDENT_ALLOWLIST.is_empty());
    for case in ORDER_DEPENDENT_ALLOWLIST {
        assert!(!case.name.is_empty());
        assert!(!case.reason.is_empty());
        assert!(!case.excluded_by.is_empty());
    }
}

proptest! {
    #![proptest_config(ProptestConfig {
        cases: 48,
        failure_persistence: Some(std::boxed::Box::new(
            FileFailurePersistence::SourceParallel("proptest-regressions"),
        )),
        ..ProptestConfig::default()
    })]

    #[test]
    fn independent_user_operations_are_order_independent_within_rounding(
        operations in prop::collection::vec(arb_operation(), USER_COUNT),
        order_a_keys in prop::collection::vec(any::<u32>(), USER_COUNT),
        order_b_keys in prop::collection::vec(any::<u32>(), USER_COUNT),
        simulated_yield in 0i128..=MAX_SIMULATED_YIELD,
    ) {
        assert_eq!(operations.len(), USER_COUNT);
        let order_a = order_from_keys(&order_a_keys, USER_COUNT);
        let order_b = order_from_keys(&order_b_keys, USER_COUNT);

        let env = Env::default();
        env.mock_all_auths();
        env.ledger().with_mut(|li| {
            li.sequence_number = 1_000;
            li.min_temp_entry_ttl = 10_000_000;
            li.min_persistent_entry_ttl = 10_000_000;
            li.max_entry_ttl = 10_000_000;
        });

        let admin = Address::generate(&env);
        let mut users = std::vec::Vec::with_capacity(USER_COUNT);
        for _ in 0..USER_COUNT {
            users.push(Address::generate(&env));
        }

        let outcome_a = execute(
            &env,
            &admin,
            &users,
            &operations,
            &order_a,
            simulated_yield,
        );
        let outcome_b = execute(
            &env,
            &admin,
            &users,
            &operations,
            &order_b,
            simulated_yield,
        );

        assert_eq!(
            sum_shares(&outcome_a.user_shares),
            outcome_a.total_shares,
            "first execution must preserve total shares"
        );
        assert_eq!(
            sum_shares(&outcome_b.user_shares),
            outcome_b.total_shares,
            "second execution must preserve total shares"
        );

        let total_delta = abs_diff(outcome_a.total_shares, outcome_b.total_shares);
        assert!(
            total_delta <= ROUNDING_TOLERANCE,
            "total shares differ by {total_delta} (order A: {:?}, order B: {:?}, ops: {:?}, yield: {simulated_yield})",
            order_a,
            order_b,
            operations
        );

        for user_index in 0..USER_COUNT {
            let shares_delta = abs_diff(
                outcome_a.user_shares[user_index],
                outcome_b.user_shares[user_index],
            );
            assert!(
                shares_delta <= ROUNDING_TOLERANCE,
                "user {user_index} shares differ by {shares_delta} (order A: {:?}, order B: {:?}, ops: {:?}, yield: {simulated_yield})",
                order_a,
                order_b,
                operations
            );

            let entitlement_delta = abs_diff(
                outcome_a.user_entitlements[user_index],
                outcome_b.user_entitlements[user_index],
            );
            assert!(
                entitlement_delta <= ROUNDING_TOLERANCE,
                "user {user_index} entitlement differs by {entitlement_delta} (order A: {:?}, order B: {:?}, ops: {:?}, yield: {simulated_yield})",
                order_a,
                order_b,
                operations
            );
        }
    }
}
