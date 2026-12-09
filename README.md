# fishtank

Powered by **Nexus Kit** (Spec Kit + Agent Skills) for deterministic, spec-driven AI engineering.

## Getting Started (4-Step Workflow)

### 1. Configure Your Tech Stack
Update line 4 in `.specify/constitution.md` (e.g., `TypeScript 5, Node.js 20, Vitest`):
```bash
npx create-nexus-kit@latest --doctor
```

### 2. Plan a Feature (`sdd-planner`)
Open your AI IDE (Antigravity, Claude Code, Cursor, or GitHub Copilot) and prompt:
> *"Plan a feature for user authentication with JWT. Do not write code yet."*

The agent reads `.specify/constitution.md`, clarifies ambiguities, and saves `.specify/tasks/001-jwt-auth-spec.md` (`Status: Draft`).

### 3. Review & Approve the Spec (`--approve`)
Review the generated spec, then lock and stamp its SHA-256 hash:
```bash
npx create-nexus-kit@latest --approve .specify/tasks/001-jwt-auth-spec.md
```
*(Tip: If you installed `npm i -g create-nexus-kit`, you can use the short alias `nexus-kit --approve ...`)*

### 4. Implement & Verify (`sdd-coder` + `sdd-verifier`)
Prompt your AI agent:
> *"Implement the approved spec `.specify/tasks/001-jwt-auth-spec.md`."*

- `sdd-coder` verifies `--verify-spec` before writing modular code and tests in `src/`.
- `sdd-verifier` audits Acceptance Criteria, marks them `[x]`, and runs `--doctor`.

### Changing Requirements Mid-Flight (Change Management)
If requirements change after approval: prompt the agent to bump `Version` in the spec, log the change in `## Change Log`, reset `Status` to `In Review`, and re-run `--approve` before coding.

## Repository Layout
- **`.specify/`**: `constitution.md`, `templates/spec-template.md`, and `tasks/*.md`.
- **`.agents/skills/`**: `sdd-planner`, `sdd-coder`, and `sdd-verifier`.
- **`AGENTS.md`, `CLAUDE.md`, `.cursor/rules/`, `.github/copilot-instructions.md`**: Automatic IDE rule adapters.
- **`src/`**: Application source code.
