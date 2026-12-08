#!/usr/bin/env bash
# Lanza una tarea en un worktree propio con herdr, partiendo de una rama LOCAL
# (sin fetch, sin push, sin PR: QA integra con `git merge --no-ff`).
# Uso: scripts/herdr/task-local.sh <ID> <kind: claude|codex> <modelo|-> <rama-base>
# Ej.:  scripts/herdr/task-local.sh T20.2 claude sonnet phase/2
# No espera al agente: imprime el nombre y el workspace y termina.
set -euo pipefail
ID="$1"; KIND="$2"; MODEL="$3"; BASE="$4"
BRIEF="docs/tasks/$ID.md"
[ -f "$BRIEF" ] || { echo "falta $BRIEF"; exit 1; }
SLUG=$(grep -m1 '^slug:' "$BRIEF" | awk '{print $2}')
BRANCH="task/$ID-$SLUG"
ROOT="$(pwd)"
WT="$(dirname "$ROOT")/soci-$ID"
NAME=$(echo "$ID" | tr '.' '-' | tr 'A-Z' 'a-z')
REF="$(dirname "$ROOT")/repo-review/crm-whatsapp-ia"

git worktree add -B "$BRANCH" "$WT" "$BASE" >/dev/null
[ -f .env ] && cp .env "$WT/.env"
# Referencia de solo lectura (repo de origen, MIT): copias sueltas, fuera de git.
if [ -d "$REF/lib" ]; then
  mkdir -p "$WT/.ref"
  cp "$REF"/lib/guion.ts "$REF"/lib/guion.test.ts "$REF"/lib/spam.ts "$REF"/lib/spam.test.ts "$WT/.ref/" 2>/dev/null || true
  grep -qx '.ref/' "$(git rev-parse --git-common-dir)/info/exclude" 2>/dev/null || echo '.ref/' >> "$(git rev-parse --git-common-dir)/info/exclude"
fi
(cd "$WT" && pnpm install --frozen-lockfile --prefer-offline >/dev/null 2>&1)

created=$(herdr workspace create --cwd "$WT" --label "$ID" --no-focus)
pane=$(printf '%s\n' "$created" | jq -r '.result.root_pane.pane_id')
ws=$(printf '%s\n' "$created" | jq -r '.result.workspace.workspace_id // .result.workspace_id')

TOOLS="Bash(pnpm:*) Bash(git:*) Bash(node:*) Bash(ls:*) Bash(cat:*) Bash(grep:*) Bash(rg:*) Bash(sed:*) Bash(find:*) Bash(wc:*) Bash(head:*) Bash(tail:*)"
if [ "$KIND" = "claude" ]; then
  herdr agent start "$NAME" --kind claude --pane "$pane" --timeout 60000 -- \
    --model "$MODEL" --permission-mode acceptEdits --allowedTools "$TOOLS" >/dev/null || true
else
  if [ "$MODEL" = "-" ]; then
    herdr agent start "$NAME" --kind codex --pane "$pane" --timeout 60000 -- -s workspace-write -a never >/dev/null || true
  else
    herdr agent start "$NAME" --kind codex --pane "$pane" --timeout 60000 -- -m "$MODEL" -s workspace-write -a never >/dev/null || true
  fi
fi

echo "$ws" > ".herdr-$ID.ws"
echo "id=$ID name=$NAME pane=$pane ws=$ws wt=$WT branch=$BRANCH"
