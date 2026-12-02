---
description: "Review this repository's memory, show entries that no longer match the code, and fix them with the user."
---

# Review memory

1. Run `npx -y threadctx@0.6.4 memory check` and show the result: entries that may be stale, conflict with the repository, or were withheld as unsafe.
2. For each one, read the files it mentions and say whether it is still true.
3. Ask the user before changing anything. Then run `npx -y threadctx@0.6.4 memory renew <id>` if it is still true, or `npx -y threadctx@0.6.4 memory forget <id>` and add a corrected entry with `npx -y threadctx@0.6.4 memory add "..."`.
4. Finish with `npx -y threadctx@0.6.4 memory list` so the user sees the result.
