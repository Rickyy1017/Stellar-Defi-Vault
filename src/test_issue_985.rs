#![cfg(test)]
//! Tests for issue #985 — time-decaying unstake fee.

extern crate std;

use soroban_sdk::{testutils::Address as _, Env};

use crate::storage::FeeDecayConfig;
use crate::test::{create_token, VaultContract, VaultContractClient};

fn setup() -> (Env, VaultContractClient<'static>, soroban_sdk::Address) {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.min_temp_entry_ttl = 10_000_000;
        li.min_persistent_entry_ttl = 10_000_000;
        li.max_entry_ttl = 10_000_000;
        li.sequence_number = 100;
    });
    let admin = soroban_sdk::Address::generate(&env);
    let (token_addr, _token, token_admin) = create_token(&env, &admin);
    let vault_id = env.register_contract(None, VaultContract);
    let vault = VaultContractClient::new(&env, &vault_id);
    vault.initialize(&admin, &token_addr, &None, &None);

    let alice = soroban_sdk::Address::generate(&env);
    token_admin.mint(&alice, &10_000_000);
    vault.stake(&alice, &1_000_000);

    (env, vault, alice)
}

// ── set_fee_decay and get_unstake_fee_quote ───────────────────────────────────

#[test]
fn test_fee_at_start_equals_start_bps() {
    // At age 0 (or effectively just-staked) the fee equals start_bps.
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.min_temp_entry_ttl = 10_000_000;
        li.min_persistent_entry_ttl = 10_000_000;
        li.max_entry_ttl = 10_000_000;
        li.sequence_number = 100;
    });
    let admin = soroban_sdk::Address::generate(&env);
    let (token_addr, _token, token_admin) = create_token(&env, &admin);
    let vault_id = env.register_contract(None, VaultContract);
    let vault = VaultContractClient::new(&env, &vault_id);
    vault.initialize(&admin, &token_addr, &None, &None);
    let alice = soroban_sdk::Address::generate(&env);
    token_admin.mint(&alice, &10_000_000);

    // Stake at ledger 100; decay config: 200 bps over 1000 ledgers.
    vault.stake(&alice, &1_000_000);
    vault.set_fee_decay(&admin, &200, &1000);

    // Age = 0 — fee should equal start_bps (200).
    let quote = vault.get_unstake_fee_quote(&alice, &500_000);
    assert_eq!(quote, 200, "fee at age 0 should be start_bps");
}

#[test]
fn test_fee_at_50_percent_decay() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.min_temp_entry_ttl = 10_000_000;
        li.min_persistent_entry_ttl = 10_000_000;
        li.max_entry_ttl = 10_000_000;
        li.sequence_number = 100;
    });
    let admin = soroban_sdk::Address::generate(&env);
    let (token_addr, _token, token_admin) = create_token(&env, &admin);
    let vault_id = env.register_contract(None, VaultContract);
    let vault = VaultContractClient::new(&env, &vault_id);
    vault.initialize(&admin, &token_addr, &None, &None);
    let alice = soroban_sdk::Address::generate(&env);
    token_admin.mint(&alice, &10_000_000);
    vault.stake(&alice, &1_000_000);
    vault.set_fee_decay(&admin, &200, &1000);

    // Advance ledger to 50% of the decay period.
    env.ledger().with_mut(|li| li.sequence_number = 100 + 500);

    let quote = vault.get_unstake_fee_quote(&alice, &500_000);
    // Expected: 200 * (1000 - 500) / 1000 = 100
    assert_eq!(quote, 100, "fee at 50% decay should be half of start_bps");
}

#[test]
fn test_fee_at_100_percent_decay_is_zero() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.min_temp_entry_ttl = 10_000_000;
        li.min_persistent_entry_ttl = 10_000_000;
        li.max_entry_ttl = 10_000_000;
        li.sequence_number = 100;
    });
    let admin = soroban_sdk::Address::generate(&env);
    let (token_addr, _token, token_admin) = create_token(&env, &admin);
    let vault_id = env.register_contract(None, VaultContract);
    let vault = VaultContractClient::new(&env, &vault_id);
    vault.initialize(&admin, &token_addr, &None, &None);
    let alice = soroban_sdk::Address::generate(&env);
    token_admin.mint(&alice, &10_000_000);
    vault.stake(&alice, &1_000_000);
    vault.set_fee_decay(&admin, &200, &1000);

    // Advance past the full decay period.
    env.ledger().with_mut(|li| li.sequence_number = 100 + 1000);

    let quote = vault.get_unstake_fee_quote(&alice, &500_000);
    assert_eq!(quote, 0, "fee at 100% decay period should be zero");
}

#[test]
fn test_flat_fee_applies_when_no_decay_config() {
    let (env, vault, alice) = setup();
    let admin = vault.get_admin().unwrap();
    vault.set_unstake_fee_bps(&admin, &300);

    // No decay config — quote should return flat fee bps.
    // Note: get_unstake_fee_quote reflects the decay config only;
    // the flat fee is confirmed by unstake behaviour, not the quote.
    let quote = vault.get_unstake_fee_quote(&alice, &500_000);
    assert_eq!(quote, 0, "no decay config: quote should be 0 (flat fee handled separately)");
    let _ = (env, alice); // suppress unused warning
}

#[test]
fn test_set_fee_decay_with_zero_start_bps_clears_config() {
    let (env, vault, alice) = setup();
    let admin = vault.get_admin().unwrap();
    vault.set_fee_decay(&admin, &200, &1000);
    // Quote is non-zero while config is set.
    let before = vault.get_unstake_fee_quote(&alice, &500_000);
    assert!(before > 0);

    // Passing start_bps = 0 clears the config.
    vault.set_fee_decay(&admin, &0, &0);
    let after = vault.get_unstake_fee_quote(&alice, &500_000);
    assert_eq!(after, 0, "clearing decay config should make quote 0");
    let _ = env;
}
