#![cfg(test)]

extern crate std;

use soroban_sdk::{
    testutils::{Address as _, Ledger as _, MockAuth, MockAuthInvoke},
    token, Address, BytesN, Env, IntoVal, String,
};

use crate::{
    balance,
    errors::{UpgradeError, VaultError},
    storage::PauseReason,
    upgrade_queue::UPGRADE_DELAY_LEDGERS,
    vault::{withdraw_only_mode::PoolMode, VaultContract, VaultContractClient},
};

const STAKE: i128 = 100_000;
const START_BALANCE: i128 = 1_000_000;

struct Fixture<'a> {
    env: Env,
    vault: VaultContractClient<'a>,
    vault_id: Address,
    token: token::Client<'a>,
    token_address: Address,
    admin: Address,
    alice: Address,
    bob: Address,
    guardian: Address,
    upgrader: Address,
}

impl<'a> Fixture<'a> {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().with_mut(|li| {
            li.sequence_number = 1_000;
            li.min_temp_entry_ttl = 10_000_000;
            li.min_persistent_entry_ttl = 10_000_000;
            li.max_entry_ttl = 10_000_000;
        });

        let admin = Address::generate(&env);
        let alice = Address::generate(&env);
        let bob = Address::generate(&env);
        let guardian = Address::generate(&env);
        let upgrader = Address::generate(&env);

        let token_address = env.register_stellar_asset_contract(admin.clone());
        let token = token::Client::new(&env, &token_address);
        let token_admin = token::StellarAssetClient::new(&env, &token_address);
        token_admin.mint(&admin, &START_BALANCE);
        token_admin.mint(&alice, &START_BALANCE);
        token_admin.mint(&bob, &START_BALANCE);

        let vault_id = env.register_contract(None, VaultContract);
        let vault = VaultContractClient::new(&env, &vault_id);
        vault.initialize(&admin, &token_address, &0_u32, &None, &None);

        Fixture {
            env,
            vault,
            vault_id,
            token,
            token_address,
            admin,
            alice,
            bob,
            guardian,
            upgrader,
        }
    }

    fn stake_alice(&self) {
        self.vault.stake(&self.alice, &STAKE);
    }

    fn reason(&self) -> BytesN<32> {
        BytesN::from_array(&self.env, &[7u8; 32])
    }
}

#[test]
fn admin_cannot_withdraw_user_principal_through_normal_path() {
    let f = Fixture::new();
    f.stake_alice();
    let shares = f.vault.shares_of(&f.alice);
    let vault_balance = f.token.balance(&f.vault_id);

    let result = f
        .env
        .mock_auths(&[MockAuth {
            address: &f.admin,
            invoke: &MockAuthInvoke {
                contract: &f.vault_id,
                fn_name: "unstake",
                args: (f.alice.clone(), shares).into_val(&f.env),
                sub_invokes: &[],
            },
        }])
        .try_unstake(&f.alice, &shares);

    assert!(result.is_err());
    assert_eq!(f.vault.shares_of(&f.alice), shares);
    assert_eq!(f.token.balance(&f.alice), START_BALANCE - STAKE);
    assert_eq!(f.token.balance(&f.vault_id), vault_balance);
}

#[test]
fn admin_extreme_reward_rate_is_bounded_without_principal_loss() {
    let f = Fixture::new();
    f.stake_alice();
    let shares = f.vault.shares_of(&f.alice);
    let vault_balance = f.token.balance(&f.vault_id);

    f.vault.set_reward_rate_bps(&50_000);
    assert_eq!(f.vault.get_reward_rate_bps(), 50_000);
    assert_eq!(
        f.vault.try_set_reward_rate_bps(&50_001),
        Err(Ok(VaultError::RateTooHigh))
    );
    assert_eq!(f.vault.get_reward_rate_bps(), 50_000);
    assert_eq!(f.vault.shares_of(&f.alice), shares);
    assert_eq!(f.token.balance(&f.vault_id), vault_balance);

    f.vault.set_reward_rate_bps(&0);
    let returned = f.vault.unstake(&f.alice, &shares);
    assert_eq!(returned, STAKE);
    assert_eq!(f.token.balance(&f.alice), START_BALANCE);
    assert_eq!(f.vault.shares_of(&f.alice), 0);
}

#[test]
fn admin_unstake_fee_ceiling_bounds_principal_harm() {
    let f = Fixture::new();
    f.stake_alice();

    f.vault.set_unstake_fee_bps(&f.admin, &2_000);
    assert_eq!(f.vault.get_unstake_fee_bps(), 2_000);
    assert_eq!(
        f.vault.try_set_unstake_fee_bps(&f.admin, &2_001),
        Err(Ok(VaultError::UnstakeFeeTooHigh))
    );
    assert_eq!(f.vault.get_unstake_fee_bps(), 2_000);

    let shares = f.vault.shares_of(&f.alice);
    let returned = f.vault.unstake(&f.alice, &shares);
    let fee = STAKE - returned;
    assert!(returned >= 80_000);
    assert!(fee <= 20_000);
    assert_eq!(f.token.balance(&f.alice), START_BALANCE - STAKE + returned);
    assert_eq!(f.vault.shares_of(&f.alice), 0);
}

#[test]
fn admin_claim_fee_ceiling_only_reaches_rewards() {
    let f = Fixture::new();
    f.vault.fund_reward_pool(&f.admin, &1_000);
    balance::set_accrued_reward(&f.env, &f.alice, 1_000);

    f.vault.set_claim_fee_bps(&f.admin, &500);
    assert_eq!(
        f.vault.try_set_claim_fee_bps(&f.admin, &501),
        Err(Ok(VaultError::UnstakeFeeTooHigh))
    );

    let claimed = f.vault.claim(&f.alice);
    assert_eq!(claimed, 950);
    assert_eq!(f.vault.get_claim_fee_reserve(), 50);
    assert!(f.vault.get_claim_fee_reserve() <= 50);
}

#[test]
fn admin_blocklist_cannot_seize_or_redirect_principal() {
    let f = Fixture::new();
    f.stake_alice();
    f.vault.block_address(&f.admin, &f.alice, &f.reason());

    assert!(f.vault.is_blocked(&f.alice));
    assert_eq!(
        f.vault.try_claim(&f.alice),
        Err(Ok(VaultError::AddressBlocked))
    );
    assert_eq!(
        f.vault.try_exit(&f.alice, &f.bob),
        Err(Ok(VaultError::AddressBlocked))
    );
    assert_eq!(f.vault.shares_of(&f.alice), STAKE);
    assert_eq!(f.token.balance(&f.alice), START_BALANCE - STAKE);

    let (principal, reward) = f.vault.exit(&f.alice, &f.alice);
    assert_eq!(principal, STAKE);
    assert_eq!(reward, 0);
    assert_eq!(f.token.balance(&f.alice), START_BALANCE);
    assert_eq!(f.vault.shares_of(&f.alice), 0);
}

#[test]
fn admin_pause_freezes_normal_exit_but_principal_stays_recoverable() {
    let f = Fixture::new();
    f.stake_alice();
    let shares = f.vault.shares_of(&f.alice);

    f.vault.pause(
        &PauseReason::Other,
        &String::from_str(&f.env, "hostile pause"),
    );
    assert!(f.vault.is_paused());
    assert_eq!(
        f.vault.try_unstake(&f.alice, &shares),
        Err(Ok(VaultError::VaultPaused))
    );
    assert_eq!(f.vault.shares_of(&f.alice), shares);

    let returned = f.vault.emergency_withdraw(&f.alice);
    assert_eq!(returned, STAKE);
    assert_eq!(f.token.balance(&f.alice), START_BALANCE);
    assert_eq!(f.vault.shares_of(&f.alice), 0);
}

#[test]
fn admin_withdraw_only_mode_is_fee_free_for_exits() {
    let f = Fixture::new();
    f.stake_alice();
    let shares = f.vault.shares_of(&f.alice);

    f.vault.set_unstake_fee_bps(&f.admin, &2_000);
    f.vault.enter_withdraw_only_mode(&f.admin);
    assert_eq!(f.vault.get_pool_mode(), PoolMode::WithdrawOnly);
    assert_eq!(
        f.vault.try_stake(&f.bob, &10_000),
        Err(Ok(VaultError::PoolShuttingDown))
    );

    let returned = f.vault.unstake(&f.alice, &shares);
    assert_eq!(returned, STAKE);
    assert_eq!(f.token.balance(&f.alice), START_BALANCE);
    assert_eq!(f.vault.shares_of(&f.alice), 0);
}

#[test]
fn admin_cannot_rescue_or_sweep_stake_or_reward_tokens() {
    let f = Fixture::new();
    f.stake_alice();
    let shares = f.vault.shares_of(&f.alice);
    let reward_token = f.env.register_stellar_asset_contract(f.admin.clone());
    f.vault.set_reward_token(&reward_token);

    assert_eq!(
        f.vault
            .try_rescue_token(&f.admin, &f.token_address, &STAKE, &f.admin),
        Err(Ok(VaultError::CannotRescueStakeToken))
    );
    assert_eq!(
        f.vault
            .try_rescue_token(&f.admin, &reward_token, &1, &f.admin),
        Err(Ok(VaultError::CannotRescueRewardToken))
    );
    assert_eq!(
        f.vault
            .try_withdraw_treasury(&f.admin, &f.token_address, &STAKE, &f.admin),
        Err(Ok(VaultError::InsufficientRewardPool))
    );
    assert_eq!(f.vault.shares_of(&f.alice), shares);
    assert_eq!(f.token.balance(&f.vault_id), STAKE);
}

#[test]
fn admin_kyc_restriction_does_not_block_existing_exit() {
    let f = Fixture::new();
    f.stake_alice();
    let shares = f.vault.shares_of(&f.alice);

    f.vault.set_kyc_required(&true);
    f.vault.set_kyc_status(&f.alice, &false);
    assert!(f.vault.try_stake(&f.bob, &10_000).is_err());
    assert!(f.vault.try_stake(&f.alice, &10_000).is_err());

    let returned = f.vault.unstake(&f.alice, &shares);
    assert_eq!(returned, STAKE);
    assert_eq!(f.token.balance(&f.alice), START_BALANCE);
    assert_eq!(f.vault.shares_of(&f.alice), 0);
}

#[test]
fn guardian_pause_only_freezes_and_cannot_use_admin_powers() {
    let f = Fixture::new();
    f.stake_alice();
    let shares = f.vault.shares_of(&f.alice);
    f.vault.set_guardian(&f.guardian);

    f.vault
        .guardian_pause(&f.guardian, &String::from_str(&f.env, "guardian freeze"));
    assert!(f.vault.is_paused());
    assert_eq!(
        f.vault.try_unstake(&f.alice, &shares),
        Err(Ok(VaultError::VaultPaused))
    );
    assert!(f.vault.try_enter_withdraw_only_mode(&f.guardian).is_err());
    assert!(f
        .vault
        .try_block_address(&f.guardian, &f.alice, &f.reason())
        .is_err());
    assert!(f
        .vault
        .try_rescue_token(&f.guardian, &f.token_address, &STAKE, &f.guardian)
        .is_err());
    assert!(f.vault.try_set_upgrader(&f.guardian, &f.guardian).is_err());

    let returned = f.vault.emergency_withdraw(&f.alice);
    assert_eq!(returned, STAKE);
    assert_eq!(f.token.balance(&f.alice), START_BALANCE);
    assert_eq!(f.vault.shares_of(&f.alice), 0);
}

#[test]
fn guardian_reward_pause_does_not_block_principal_exit() {
    let f = Fixture::new();
    f.stake_alice();
    let shares = f.vault.shares_of(&f.alice);
    f.vault.set_guardian(&f.guardian);

    f.vault.set_rewards_paused(&f.guardian, &true);
    assert!(f.vault.get_rewards_paused());

    let returned = f.vault.unstake(&f.alice, &shares);
    assert_eq!(returned, STAKE);
    assert_eq!(f.token.balance(&f.alice), START_BALANCE);
    assert_eq!(f.vault.shares_of(&f.alice), 0);

    f.vault.set_rewards_paused(&f.guardian, &false);
    assert!(!f.vault.get_rewards_paused());
}

#[test]
fn guardian_can_cancel_queued_upgrade() {
    let f = Fixture::new();
    let hash = BytesN::from_array(&f.env, &[9u8; 32]);
    f.vault.set_upgrader(&f.admin, &f.upgrader);
    f.vault.set_guardian(&f.guardian);

    f.vault.queue_upgrade(&f.upgrader, &hash);
    assert!(f.vault.get_pending_upgrade().is_some());
    f.vault.cancel_upgrade(&f.guardian);
    assert!(f.vault.get_pending_upgrade().is_none());
}

#[test]
fn upgrader_role_disables_immediate_admin_upgrade_and_enforces_delay() {
    let f = Fixture::new();
    f.stake_alice();
    let hash = BytesN::from_array(&f.env, &[9u8; 32]);
    f.vault.set_upgrader(&f.admin, &f.upgrader);
    assert_eq!(f.vault.get_upgrader(), Some(f.upgrader.clone()));

    assert_eq!(
        f.vault.try_upgrade_wasm(&f.admin, &hash),
        Err(Ok(VaultError::Unauthorized))
    );
    assert_eq!(
        f.vault.try_queue_upgrade(&f.admin, &hash),
        Err(Ok(UpgradeError::Unauthorized))
    );

    f.vault.queue_upgrade(&f.upgrader, &hash);
    let (queued_hash, executable_at) = f.vault.get_pending_upgrade().unwrap();
    assert_eq!(queued_hash, hash);
    assert_eq!(
        executable_at,
        f.env.ledger().sequence() + UPGRADE_DELAY_LEDGERS
    );

    assert_eq!(
        f.vault.try_execute_upgrade(&f.upgrader),
        Err(Ok(UpgradeError::UpgradeNotReady))
    );
    assert_eq!(
        f.vault.try_execute_upgrade(&f.admin),
        Err(Ok(UpgradeError::Unauthorized))
    );

    let shares = f.vault.shares_of(&f.alice);
    let returned = f.vault.unstake(&f.alice, &shares);
    assert_eq!(returned, STAKE);
    assert_eq!(f.token.balance(&f.alice), START_BALANCE);

    f.env.ledger().with_mut(|li| {
        li.sequence_number += UPGRADE_DELAY_LEDGERS;
    });
    f.vault.cancel_upgrade(&f.upgrader);
    assert!(f.vault.get_pending_upgrade().is_none());
}

#[test]
fn upgrader_cannot_use_admin_only_powers() {
    let f = Fixture::new();
    f.stake_alice();
    let shares = f.vault.shares_of(&f.alice);
    let hash = BytesN::from_array(&f.env, &[9u8; 32]);
    f.vault.set_upgrader(&f.admin, &f.upgrader);

    assert!(f
        .vault
        .try_block_address(&f.upgrader, &f.alice, &f.reason())
        .is_err());
    assert!(f.vault.try_enter_withdraw_only_mode(&f.upgrader).is_err());
    assert!(f
        .vault
        .try_rescue_token(&f.upgrader, &f.token_address, &STAKE, &f.upgrader)
        .is_err());
    assert_eq!(
        f.vault.try_cancel_upgrade(&f.upgrader),
        Err(Ok(UpgradeError::NoUpgradeQueued))
    );
    assert_eq!(
        f.vault.try_upgrade_wasm(&f.upgrader, &hash),
        Err(Ok(VaultError::Unauthorized))
    );

    let returned = f.vault.unstake(&f.alice, &shares);
    assert_eq!(returned, STAKE);
    assert_eq!(f.token.balance(&f.alice), START_BALANCE);
}
