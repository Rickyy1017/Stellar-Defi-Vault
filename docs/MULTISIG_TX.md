# Vaultctl unsigned multisig transactions

Admin operations can be prepared once and reviewed by multiple signers:

```sh
vaultctl tx build set-rate 500 --unsigned
vaultctl tx build fund 10000000 --unsigned
vaultctl tx build pause Maintenance "security review" --unsigned
vaultctl tx build unpause --unsigned
```

`tx build --unsigned` prints the base64 unsigned envelope, a decoded Stellar CLI
XDR view, attached simulation output, function/arguments, and transaction hash.
The signers should compare the transaction hash and decoded operation out of
band before signing.

Collect signatures with Stellar CLI:

```sh
echo '<ENVELOPE>' | stellar tx sign --sign-with-key <IDENTITY>
```

Combine envelopes produced by signers using your configured Stellar
multisig/multisignature workflow, then submit:

```sh
echo '<COMBINED_ENVELOPE>' | stellar tx send --network <network>
```

Stellar CLI also supports `stellar tx sign` and `stellar tx send` for local
XDR files/pipes. Use `stellar tx hash <ENVELOPE>` to calculate the network
transaction hash for independent confirmation.
