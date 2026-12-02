# AGENTS.md — eqrmss

Standing instructions for any coding agent working in this repository.

## What this is
- eqrmss: a Foundry VTT game system (Foundry V14, Build 368) implementing an EverQuest-flavored ruleset on Rolemaster-style mechanics.
- Plain JavaScript + Handlebars templates. No build step; files are served as-is.

## Hard rules
1. **Never invent game numbers.** Stats, caps, costs, damage values, spell/AA data, and table entries come from David or from data already in the repo / the eqrmss data service. If a number is not in evidence, stop and flag it as a placeholder — do not fill it in from general knowledge.
2. **David is the authority on rules and canon.** Where the rules are silent or ambiguous, do not choose silently: implement the literal instruction, and list every assumption you made at the end.
3. **No commit, no push, no sync script.** Make the edit, run the checks, show the diff. Committing, pushing, and running sync-eqrmss.sh are David's steps, after he reviews.
4. **Small, contained changes.** Touch only the files the task names. Do not refactor, rename, or "clean up" neighbouring code on your own initiative. Note anything extra you think should change — as a note, not an edit.
5. **Never replace a whole file to change a few lines.** Edit in place, minimally.

## Validation (run after every edit, report the output)
- Every edited `.js` file: `node --check <file>` — use the newest Node available on the machine; an old Node can pass files with syntax errors that current Chrome rejects.
- Every edited `.html` template: verify Handlebars block balance — every `{{#if}}` / `{{#each}}` / `{{#unless}}` has its matching closer, in order. A JS-only check does NOT catch a broken template.
- Every edited `.json` file: parse it (e.g. `python3 -m json.tool <file>`).
- Finish with `git diff` and `git status --short` so the change can be reviewed.

## Known traps in this codebase
- Foundry V14 places tiles/regions about their **anchor point** (default 0.5/0.5), not their centre. For placement bugs, inspect the stored data and placeable bounds before changing any math.
- Converting jQuery-style handlers to vanilla DOM (`querySelectorAll` + `addEventListener`) needs one more closing paren than the original pattern.
- Service data records (eqrmss-data) are envelopes: the Foundry document lives under `payload`; edit `payload.system.*`, never top-level keys.

## Working style
- State your plan in a few lines before editing.
- If a check fails, stop and report the failure verbatim; do not stack more edits on top of a failing state.
- End every task with: files changed, checks run and their results, assumptions made, and anything you deliberately did NOT do.
