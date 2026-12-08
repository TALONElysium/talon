# TALON

A smart-contract wallet for Elysium (chain 99901) controlled by two post-quantum keys. There is no
ECDSA owner anywhere in the account.

| Key | Scheme | Lives | Does |
| --- | --- | --- | --- |
| Spending key | Falcon-512 (lattice) | on your device, encrypted | everyday sends inside limits you set |
| Vault key | Winternitz one-time signatures (keccak256 only) | a 24-word phrase on paper | anything: large sends, limits, allowed apps, replacing the spending key |

Every vault action burns one key and commits the next, so no vault key signs twice. The account
address is fixed by the two keys (CREATE2), so it can receive funds before it is deployed, and it can
be found again from the phrase alone.

## Numbers (measured on a local chain with Elysium's chain id)

| | Gas |
| --- | --- |
| Falcon-512 verify + send | about 1.96M |
| Vault action | about 172K |
| Create an account | about 230K |

## Layout

- `contracts/src` — `FalconVerifier.sol` (SHAKE-256 in Yul, NTT over q = 12289), `Winternitz.sol`,
  `TalonAccount.sol`, `TalonFactory.sol` (clones + successor registry).
- `lib/` — key generation, signing and digests shared by the browser, the server and the tests.
- `server/` — static site, stats, activity and an optional courier that pays gas for signed actions.
- `client/` — site, docs and wallet.

## Run it

```
npm install
npm run dev      # local chain + contracts + site on http://localhost:8380
npm test         # library tests, then 42 end-to-end checks against deployed contracts
```

Foundry (`forge`, `anvil`) is required. `contracts/foundry.toml` keeps `via_ir = false`: the IR
pipeline makes the Keccak permutation about four times more expensive.

## Deploy

```
DEPLOYER_KEY=0x… node tools/deploy.mjs
```

Then start the server with `FACTORY_ADDR`, `START_BLOCK`, `RPC_URL`, and optionally `COURIER_KEY`
(a funded key that relays signed actions; without it the user's browser wallet pays gas).

## License

MIT
