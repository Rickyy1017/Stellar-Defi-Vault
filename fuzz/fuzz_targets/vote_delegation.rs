#![no_main]

use libfuzzer_sys::fuzz_target;
use soroban_sdk::{testutils::Address as _, token, Address, Env};
use stellar_defi_vault::{VaultContract, VaultContractClient};

fuzz_target!(|input: &[u8]| {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    let charlie = Address::generate(&env);
    let token_id = env.register_stellar_asset_contract(admin.clone());
    let token_admin = token::StellarAssetClient::new(&env, &token_id);
    let vault_id = env.register_contract(None, VaultContract);
    let vault = VaultContractClient::new(&env, &vault_id);
    vault.initialize(&admin, &token_id, &0, &None, &None);

    for user in [&alice, &bob, &charlie] {
        token_admin.mint(user, &1_000_000);
        vault.stake(user, &100_000);
    }

    let _ = vault.try_set_max_vote_weight_bps(&admin, &2500);
    for action in input.iter().take(128) {
        match *action % 6 {
            0 => {
                let _ = vault.try_delegate_vote_weight(&alice, &bob);
            }
            1 => {
                let _ = vault.try_delegate_vote_weight(&bob, &charlie);
            }
            2 => {
                let _ = vault.try_delegate_vote_weight(&charlie, &alice);
            }
            3 => {
                let _ = vault.try_delegate_vote_weight(&bob, &alice);
            }
            4 => {
                let _ = vault.try_revoke_vote_delegation(&alice);
            }
            _ => {
                let _ = vault.try_revoke_vote_delegation(&bob);
            }
        }

        for user in [&alice, &bob, &charlie] {
            if vault.get_delegated_vote_weight(user) > 0 {
                assert!(vault.get_vote_delegate(user).is_none());
            }
        }
    }
});
