#![cfg(test)]

extern crate std;

#[cfg(feature = "strategies")]
use soroban_sdk::{contract, contractimpl, symbol_short};
use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    token, Address, Env,
};

use crate::{
    balance,
    errors::{VaultError, VaultFeature5Error},
    vault::{VaultContract, VaultContractClient, LEDGERS_PER_DAY},
};

#[cfg(feature = "strategies")]
#[contract]
pub struct KeeperMockStrategy;

#[cfg(feature = "strategies")]
#[contractimpl]
impl KeeperMockStrategy {
    pub fn deposit(_env: Env, _from: Address, _amount: i128) {}

    pub fn assets(env: Env) -> i128 {
        env.storage()
            .instance()
            .get(&symbol_short!("val"))
            .unwrap_or(0)
    }

    pub fn set_assets(env: Env, value: i128) {
        env.storage().instance().set(&symbol_short!("val"), &value);
    }
}

struct Fixture<'a> {
    env: Env,
    vault: VaultContractClient<'a>,
    vault_id: Address,
    token: token::Client<'a>,
    token_admin: token::StellarAssetClient<'a>,
    admin: Address,
    alice: Address,
}

impl<'a> Fixture<'a> {
    fn new() -> Self {
        Self::with_min_ttl(10_000_000)
    }

    fn with_min_ttl(min_ttl: u32) -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.budget().reset_unlimited();
        env.ledger().with_mut(|li| {
            li.sequence_number = 1_000;
            li.min_temp_entry_ttl = min_ttl;
            li.min_persistent_entry_ttl = min_ttl;
            li.max_entry_ttl = 10_000_000;
        });

        let admin = Address::generate(&env);
        let alice = Address::generate(&env);
        let token_addr = env.register_stellar_asset_contract(admin.clone());
        let token = token::Client::new(&env, &token_addr);
        let token_admin = token::StellarAssetClient::new(&env, &token_addr);

        let vault_id = env.register_contract(None, VaultContract);
        let vault = VaultContractClient::new(&env, &vault_id);
        vault.initialize(&admin, &token_addr, &500_u32, &None, &None);
        token_admin.mint(&alice, &100_000);

        Fixture {
            env,
            vault,
            vault_id,
            token,
            token_admin,
            admin,
            alice,
        }
    }

    fn seed_position(&self, user: &Address, shares: i128) {
        self.env.as_contract(&self.vault_id, || {
            balance::set_shares(&self.env, user, shares);
            balance::set_total_shares(&self.env, balance::get_total_shares(&self.env) + shares);
            balance::set_total_deposited(
                &self.env,
                balance::get_total_deposited(&self.env) + shares,
            );
        });
    }

    fn seed_accrued(&self, user: &Address, amount: i128) {
        self.env.as_contract(&self.vault_id, || {
            balance::set_accrued_reward(&self.env, user, amount);
        });
    }

    fn mint_to_vault(&self, amount: i128) {
        self.token_admin.mint(&self.vault_id, &amount);
    }

    fn total_shares(&self) -> i128 {
        self.env
            .as_contract(&self.vault_id, || balance::get_total_shares(&self.env))
    }

    fn total_deposited(&self) -> i128 {
        self.env
            .as_contract(&self.vault_id, || balance::get_total_deposited(&self.env))
    }

    fn accrued_reward(&self, user: &Address) -> i128 {
        self.env.as_contract(&self.vault_id, || {
            balance::get_accrued_reward(&self.env, user)
        })
    }

    fn set_ledger(&self, ledger: u32) {
        self.env.ledger().with_mut(|li| li.sequence_number = ledger);
    }

    fn advance(&self, ledgers: u32) {
        self.env
            .ledger()
            .with_mut(|li| li.sequence_number += ledgers);
    }

    #[cfg(feature = "strategies")]
    fn strategy_high_water_mark(&self) -> i128 {
        self.env.as_contract(&self.vault_id, || {
            crate::vault_extensions_765_768::get_strategy_records(&self.env)
                .get(0)
                .unwrap()
                .high_water_mark
        })
    }
}

#[test]
fn compound_twice_same_ledger_does_not_double_apply() {
    let f = Fixture::new();
    let alice = f.alice.clone();
    f.seed_position(&alice, 10_000);
    f.seed_accrued(&alice, 2_000);
    f.vault.set_auto_compound(&alice, &true);

    assert_eq!(f.vault.try_compound(&alice), Ok(Ok(())));

    let shares_after_first = f.vault.shares_of(&alice);
    let total_shares_after_first = f.total_shares();
    let total_deposited_after_first = f.total_deposited();
    assert_eq!(shares_after_first, 12_000);
    assert_eq!(total_shares_after_first, 12_000);
    assert_eq!(total_deposited_after_first, 12_000);
    assert_eq!(f.accrued_reward(&alice), 0);

    assert_eq!(f.vault.try_compound(&alice), Ok(Ok(())));

    assert_eq!(f.vault.shares_of(&alice), shares_after_first);
    assert_eq!(f.total_shares(), total_shares_after_first);
    assert_eq!(f.total_deposited(), total_deposited_after_first);
    assert_eq!(f.accrued_reward(&alice), 0);
}

#[test]
fn compound_without_opt_in_twice_returns_typed_error() {
    let f = Fixture::new();
    let alice = f.alice.clone();
    f.seed_position(&alice, 10_000);
    f.seed_accrued(&alice, 2_000);

    assert_eq!(
        f.vault.try_compound(&alice),
        Err(Ok(VaultFeature5Error::AutoCompoundNotEnabled))
    );
    assert_eq!(
        f.vault.try_compound(&alice),
        Err(Ok(VaultFeature5Error::AutoCompoundNotEnabled))
    );

    assert_eq!(f.vault.shares_of(&alice), 10_000);
    assert_eq!(f.accrued_reward(&alice), 2_000);
}

#[test]
fn compound_for_twice_same_ledger_does_not_double_apply() {
    let f = Fixture::new();
    let alice = f.alice.clone();
    let keeper = Address::generate(&f.env);
    f.seed_position(&alice, 10_000);
    f.seed_accrued(&alice, 2_000);
    f.vault.set_auto_compound(&alice, &true);
    f.vault.authorize_keeper(&alice, &keeper);

    assert_eq!(f.vault.try_compound_for(&keeper, &alice), Ok(Ok(())));

    let shares_after_first = f.vault.shares_of(&alice);
    let total_deposited_after_first = f.total_deposited();
    assert_eq!(shares_after_first, 12_000);
    assert_eq!(total_deposited_after_first, 12_000);

    assert_eq!(f.vault.try_compound_for(&keeper, &alice), Ok(Ok(())));

    assert_eq!(f.vault.shares_of(&alice), shares_after_first);
    assert_eq!(f.total_deposited(), total_deposited_after_first);
    assert_eq!(f.accrued_reward(&alice), 0);
}

#[test]
fn process_withdrawal_queue_twice_same_ledger_does_not_double_pay() {
    let f = Fixture::new();
    let alice = f.alice.clone();
    f.seed_position(&alice, 10_000);
    f.mint_to_vault(100_000);
    f.vault.enable_withdrawal_queue(&f.admin, &true);

    let queued = f.vault.unstake(&alice, &4_000);
    assert_eq!(queued, 0);
    assert_eq!(f.vault.get_queue_position(&alice), Some(0));

    f.vault.enable_withdrawal_queue(&f.admin, &false);
    let balance_before = f.token.balance(&alice);

    assert_eq!(
        f.vault.try_process_withdrawal_queue(&f.admin, &10),
        Ok(Ok(()))
    );

    let balance_after_first = f.token.balance(&alice);
    let shares_after_first = f.vault.shares_of(&alice);
    assert_eq!(balance_after_first - balance_before, 4_000);
    assert_eq!(f.vault.get_queue_position(&alice), None);

    assert_eq!(
        f.vault.try_process_withdrawal_queue(&f.admin, &10),
        Ok(Ok(()))
    );

    assert_eq!(f.token.balance(&alice), balance_after_first);
    assert_eq!(f.vault.shares_of(&alice), shares_after_first);
    assert_eq!(f.vault.get_queue_position(&alice), None);
}

#[test]
fn take_share_price_snapshot_same_ledger_repeat_returns_false_without_duplicate() {
    let f = Fixture::new();
    f.seed_position(&f.alice, 10_000);

    assert!(f.vault.take_share_price_snapshot());

    let history = f.vault.get_share_price_history();
    assert_eq!(history.len(), 1);
    let first = history.get(0).unwrap();
    assert_eq!(first.ledger, 1_000);
    assert_eq!(first.price_numerator, 10_000);
    assert_eq!(first.price_denominator, 10_000);

    assert!(!f.vault.take_share_price_snapshot());
    assert_eq!(f.vault.get_share_price_history().len(), 1);

    f.advance(LEDGERS_PER_DAY);

    assert!(f.vault.take_share_price_snapshot());
    let history_after_day = f.vault.get_share_price_history();
    assert_eq!(history_after_day.len(), 2);
    assert_eq!(
        history_after_day.get(1).unwrap().ledger,
        1_000 + LEDGERS_PER_DAY
    );
}

#[test]
fn take_value_snapshot_twice_same_ledger_preserves_financial_state() {
    let f = Fixture::new();
    let alice = f.alice.clone();
    f.seed_position(&alice, 10_000);
    f.seed_accrued(&alice, 2_000);

    let first = match f.vault.try_take_value_snapshot(&alice) {
        Ok(Ok(snapshot)) => snapshot,
        _ => panic!("first take_value_snapshot must return cleanly"),
    };
    let second = match f.vault.try_take_value_snapshot(&alice) {
        Ok(Ok(snapshot)) => snapshot,
        _ => panic!("second take_value_snapshot must return cleanly"),
    };

    assert_eq!(first, second);
    assert_eq!(first.principal, 10_000);
    assert_eq!(first.pending_reward, 2_000);
    assert_eq!(first.total_value, 12_000);
    assert_eq!(first.appreciation_bps_since_last, 0);
    assert_eq!(second.appreciation_bps_since_last, 0);

    assert_eq!(f.vault.shares_of(&alice), 10_000);
    assert_eq!(f.accrued_reward(&alice), 2_000);
    assert_eq!(f.total_shares(), 10_000);
    assert_eq!(f.total_deposited(), 10_000);
    assert_eq!(f.vault.get_total_appreciation_bps(&alice), 0);

    let log = f.vault.get_value_appreciation_log(&alice);
    assert_eq!(log.len(), 2);
    assert_eq!(log.get(0).unwrap(), first);
    assert_eq!(log.get(1).unwrap(), second);
}

#[test]
fn extend_contract_ttl_twice_same_ledger_is_clean_and_keeps_instance_alive() {
    let f = Fixture::with_min_ttl(100);
    f.vault.set_ttl_extension_threshold(&f.admin, &5_000_u32);
    let keeper = Address::generate(&f.env);

    f.vault.extend_contract_ttl(&keeper);
    f.vault.extend_contract_ttl(&keeper);

    f.set_ledger(3_000);
    assert_eq!(f.vault.get_reward_rate_bps(), 500);
}

#[cfg(feature = "strategies")]
#[test]
fn harvest_twice_same_ledger_harvests_gain_once() {
    let f = Fixture::new();
    f.mint_to_vault(100_000);
    let adapter_id = f.env.register_contract(None, KeeperMockStrategy);
    let adapter = KeeperMockStrategyClient::new(&f.env, &adapter_id);

    f.vault.allocate_to_strategy(&f.admin, &adapter_id, &50_000);
    adapter.set_assets(&60_000);
    let keeper = Address::generate(&f.env);

    assert_eq!(f.vault.try_harvest(&keeper), Ok(Ok(10_000)));

    let allocation_after_first = f.vault.get_strategy_allocation(&adapter_id);
    let high_water_mark_after_first = f.strategy_high_water_mark();
    assert_eq!(allocation_after_first, 60_000);
    assert_eq!(high_water_mark_after_first, 60_000);

    assert_eq!(f.vault.try_harvest(&keeper), Ok(Ok(0)));

    assert_eq!(
        f.vault.get_strategy_allocation(&adapter_id),
        allocation_after_first
    );
    assert_eq!(f.strategy_high_water_mark(), high_water_mark_after_first);
}

#[test]
fn record_apy_snapshot_second_same_ledger_returns_typed_error() {
    let f = Fixture::new();
    let keeper = Address::generate(&f.env);

    assert_eq!(f.vault.try_record_apy_snapshot(&keeper), Ok(Ok(())));

    let history_once = f.vault.get_apy_history();
    assert_eq!(history_once.len(), 1);
    let first = history_once.get(0).unwrap();
    assert_eq!(first.apy_bps, 500);
    assert_eq!(first.ledger, 1_000);

    assert_eq!(
        f.vault.try_record_apy_snapshot(&keeper),
        Err(Ok(VaultError::EpochNotFinalized))
    );
    assert_eq!(f.vault.get_apy_history().len(), 1);

    f.advance(LEDGERS_PER_DAY);

    assert_eq!(f.vault.try_record_apy_snapshot(&keeper), Ok(Ok(())));

    let history_after_day = f.vault.get_apy_history();
    assert_eq!(history_after_day.len(), 2);
    assert_eq!(history_after_day.get(0).unwrap(), first);
    assert_eq!(
        history_after_day.get(1).unwrap().ledger,
        1_000 + LEDGERS_PER_DAY
    );
}
