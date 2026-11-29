# Supervisory Git & PR Workflow — Centinel Fin AI

This rule defines the spec-driven **Issue → Branch → Pull Request → Human Code Review** workflow for `JanithCB/Centinel-Fin-AI`.
It aligns with the repository's current state (existing branches, multi-module architecture, and transition from direct `main` commits to a formal review cycle).

---

## 1. Ground Rules & Repository Alignment
- **Current Baseline**: `main` is the authoritative source of truth. Historical commits directly to `main` remain in place, but **from this point forward, NO direct commits or pushes to `main` are permitted**.
- **Working Tree Cleanliness**: Before starting any task, verify the local working tree is clean and synced with `origin/main` (`git fetch origin && git checkout main && git pull`).
- **Existing Branches**: If resuming work on an existing branch (e.g., `feature/pg-be-*` or `feature/secure-auth-onboarding`), synchronize it with `origin/main` first (`git merge origin/main`) before making new changes.

---

## 2. Phase 1 — Spec-Driven GitHub Issue
Before writing or altering code for a feature, bug fix, or refactor:
1. Formulate a concise specification with:
   - **Goal & Context**
   - **Data Contracts / API Signatures** (Spring Boot DTOs, Supabase schema, Next.js types, or Extension messaging)
   - **Acceptance Criteria & Test Plan**
2. Create the GitHub Issue using the GitHub CLI:
   ```bash
   gh issue create --title "<type>(<scope>): <concise title>" --body "<spec, data contracts, and acceptance criteria>"
   ```
   *Common scopes*: `api`, `purchase`, `identity`, `portal`, `extension`, `security`, `n8n`.
   *Common types*: `feat`, `fix`, `refactor`, `test`, `docs`.

---

## 3. Phase 2 — Feature Branching & Module Verification
1. Branch off the up-to-date `main`:
   ```bash
   git checkout main
   git pull origin main
   git checkout -b feature/issue-<id>-<short-description>
   # or for bug fixes:
   git checkout -b fix/issue-<id>-<short-description>
   ```
2. Implement the changes strictly within the issue scope.
3. Verify test suites based on modified modules:
   - **Backend (Spring Boot)**: Run `./mvnw test` (or `mvnw.cmd test` on Windows) to verify all unit/integration tests pass.
   - **Frontend (Next.js)**: If modifying `frontend/`, run `npm run test` or `npm run build` inside `frontend/`.
   - **Extension**: If modifying `chrome-extension/`, verify manifest syntax and extension scripts.

---

## 4. Phase 3 — Open Pull Request Linked to Issue
1. Push the branch to origin:
   ```bash
   git push -u origin HEAD
   ```
2. Open the Pull Request via `gh`:
   ```bash
   gh pr create --title "<type>(<scope>): <title>" --body "Closes #<id>

   ### Summary of Changes
   - ...

   ### Verification
   - [x] Backend tests passed
   - [x] Tested locally"
   ```
   *Note*: Using `Closes #<id>` ensures GitHub automatically links and closes the issue upon merging.

---

## 5. Phase 4 — Human-in-the-Loop Review Checkpoint
- **PAUSE & NOTIFY**: Never merge the Pull Request automatically.
- Provide the user with the PR URL and summarize the diff.
- Wait for the user to review the PR on GitHub (audit files changed, leave inline review comments).
- If the user provides feedback or requests changes:
  1. Apply the requested changes on the same branch.
  2. Push the fix commits to the branch (`git push`).
  3. Wait for the user's final approval to squash and merge via the GitHub UI or `gh pr merge --squash`.
