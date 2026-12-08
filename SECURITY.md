# Security

The contracts have not had an independent audit. Start with amounts you are comfortable with.

What the tests cover: the on-chain Falcon-512 verifier accepts and rejects exactly as the reference
implementation in `@noble/post-quantum` does (wrong message, wrong key, changed salt, flipped bit,
oversized norm), one-time vault keys cannot be replayed, and the spending key cannot exceed its limits.

Known properties worth reading before you rely on it:

- A vault key signs once. The wallet refuses to sign a second, different message with the same key.
  Signing two messages with one Winternitz key by other means can leak enough to forge a third.
- The spending key lives in the browser, encrypted with your password (PBKDF2, AES-GCM). The vault
  phrase is never stored.
- A courier that submits your transaction cannot change it; it can only decline to send it.

Report issues privately through a GitHub security advisory on this repository.
