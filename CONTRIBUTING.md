# Contributing

Thanks for helping! Three ways, from quickest to most involved:

1. **Report a bug.** Open an issue with what you did, what you expected and what happened instead. Please never
   paste `.env` files, tokens, recordings or logs that contain private data.
2. **Suggest a feature.** Open an issue that describes the problem it solves before writing code, so we can agree
   on the approach first.
3. **Send code.** Each folder is a standalone npm project:

   ```bash
   cd server
   npm install
   npx prisma generate
   npm test            # all tests must pass

   cd ../web
   npm install
   npx tsc --noEmit    # must be clean
   ```

   Tests use made-up data only (`example.com` emails, fake keys). Every bug fix comes with a test that fails
   without it.

Security problems: please follow [SECURITY.md](SECURITY.md) instead of opening a public issue.
