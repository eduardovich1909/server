# Water and thirst implementation plan

> Implement and verify the steps independently before integrating through a checked pull request.

**Goal:** A player can drink water from a personal inventory slot; inventory and the HUD agree on saved hydration.

**Architecture:** Keep hydration per character in PostgreSQL. Serialize hydration updates with other inventory writers through the character lock. Use an opt-in server flag, one online timer sharing the existing HUD loop, and confirmed snapshots instead of optimistic UI.

- [x] Verify drink/decay, stale revision, replay, wrong item, wrong owner, last bottle and rollback in automated tests.
- [x] Expose the action through the existing inventory CEF and bind only authoritative HUD values.
- [ ] Check the locked runtime, bundled client, full suite, database storage and visual layout. Publish via checked PR. Record pending live GTA acceptance.

No idle/offline catch-up, HP penalty, new items, extra keyboard bindings, or live flag changes in this slice.
