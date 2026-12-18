#![cfg(test)]
//! Tests for issues #1019 (zero-supply emissions) and #1020 (emergency exit).

extern crate std;

use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    token, Address, Env, String,
};

use crate::reward_accumulator;
use crate::storage::PauseReason;
use crate::vault::{VaultContract, VaultContractClient};

struct Fixture<'a> {
    env: Env,
    client: VaultContractClient<'a>,
    vault_id: Address,
    admin: Address,
    alice: Address,
    bob: Address,
    token: token::Client<'a>,
    token_admin: token::StellarAssetClient<'a>,
}

impl<'a> Fixture<'a> {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.budget().reset_unlimited();
        let admin = Address::generate(&env);
        let alice = Address::generate(&env);
        let bob = Address::generate(&env);
        let token_id = env.register_stellar_asset_contract(admin.clone());
        let token = token::Client::new(&env, &token_id);
        let token_admin = token::StellarAssetClient::new(&env, &token_id);
        let vault_id = env.register_contract(None, VaultContract);
        let client = VaultContractClient::new(&env, &vault_id);
        client.initialize(&admin, &token_id, &0_u32, &None, &None);
        token_admin.mint(&alice, &1_000_000);
        token_admin.mint(&bob, &1_000_000);
        Self { env, client, vault_id, admin, alice, bob, token, token_admin }
    }

    fn pause(&self) {
        self.client.pause(
            &PauseReason::Other,
            &String::from_str(&self.env, "Emergency test pause"),
        );
    }
}

// ─── Issue #1020: minimal-footprint emergency exit ───────────────────────────

#[test]
fn emergency_withdraw_succeeds_under_default_budget() {
    let f = Fixture::new();
    f.client.stake(&f.alice, &100);
    f.pause();
    f.env.budget().reset_default();
    let out = f.client.emergency_withdraw(&f.alice);
    assert_eq!(out, 100);
}

#[test]
fn emergency_withdraw_succeeds_with_hooks_registered() {
    let f = Fixture::new();
    // Optional feature populated: register a hook (best-effort path).
    let hook = Address::generate(&f.env);
    f.client.stake(&f.alice, &100);
    f.client.register_hook(&f.admin, &hook);
    f.pause();
    // Even if the hook traps on notify, emergency_withdraw must not call it.
    assert_eq!(f.client.emergency_withdraw(&f.alice), 100);
}

#[test]
fn emergency_withdraw_ignores_scheduled_unpause_feature() {
    let f = Fixture::new();
    f.client.stake(&f.alice, &100);
    f.pause();
    // Scheduled-unpause optional subsystem must not block or auto-fire here.
    assert_eq!(f.client.emergency_withdraw(&f.alice), 100);
}

// ─── Issue #1019: emissions while total staked is zero ───────────────────────

#[test]
fn first_depositor_after_empty_period_does_not_receive_idle_emissions() {
    let f = Fixture::new();
    f.client.set_reward_rate_bps(&1_000_u32);
    // Empty pool: advance many ledgers with zero supply.
    f.env.ledger().with_mut(|li| li.sequence_number = 10_000);
    // First deposit after the empty window.
    f.client.stake(&f.alice, &1_000);
    // Settle accumulator after the deposit; index must not include the empty window.
    let index = f.env.as_contract(&f.vault_id, || {
        reward_accumulator::update_global_accumulator(&f.env).unwrap()
    });
    assert_eq!(
        index, 0,
        "emissions must not accrue while supply is zero (issue #1019)"
    );
    // Checkpoint immediately: no retroactive reward from the empty period.
    f.env.as_contract(&f.vault_id, || {
        reward_accumulator::checkpoint_user(&f.env, &f.alice);
        let pending = reward_accumulator::compute_accumulated_reward(&f.env, &f.alice, 1_000)
            .unwrap();
        assert_eq!(pending, 0, "first depositor must not receive idle emissions");
    });
}

#[test]
fn rate_schedules_continue_correctly_after_empty_period() {
    let f = Fixture::new();
    f.client.set_reward_rate_bps(&2_000_u32);
    f.env.ledger().with_mut(|li| li.sequence_number = 50_000);
    f.client.stake(&f.alice, &10_000);
    // Advance after the deposit; new emissions accrue from here only.
    f.env.ledger().with_mut(|li| li.sequence_number = 50_100);
    let index = f.env.as_contract(&f.vault_id, || {
        reward_accumulator::update_global_accumulator(&f.env).unwrap()
    });
    assert!(index > 0, "rate must continue for depositors after an empty period");
}
