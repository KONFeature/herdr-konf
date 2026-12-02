#!/bin/sh
# agent.sh <variant>: a stand-in for a Pi agent, for a picture. It prints a plausible Pi screen and
# reports what Pi reports (OSC 7501): the root status, and sub-records as pi-subagents does.
# Variants: workflow, scout, blocked, done, idle.

b64() { printf '%s' "$1" | base64 | tr -d '\n'; }
# root <state> <message>
root() { printf '\033]7501;state=%s:app=pi:msg=%s\033\\' "$1" "$(b64 "$2")"; }
# rec <state> <id> <title> <message> [kind]
rec() {
  printf '\033]7501;state=%s:id=%s:app=pi-subagents%s:title=%s:msg=%s\033\\' \
    "$1" "$2" "${5:+:kind=$5}" "$(b64 "$3")" "$(b64 "$4")"
}
screen() { printf '\033[2J\033[H'; printf '%b' "$1"; }

printf '\033]0;%s\007' "pi"

case "$1" in
workflow)
  screen '\033[1mpi\033[0m  \033[2m~/Developer/atlas-api\033[0m\n\n\033[2m> add a per-key rate limit and have it reviewed\033[0m\n\nI added `allowed()` to src/limits.ts and started the review workflow:\nthe reviewer reads the diff, the tests run, the docs agent updates README.\n\n  \033[36m●\033[0m workflow  review · tests · docs\n'
  root working "Running workflow"
  rec working subagents/7f3a91c2d4e5 workflow Running
  rec working subagents/7f3a91c2d4e5.review review "Running read"
  rec done subagents/7f3a91c2d4e5.tests tests Finished
  rec working subagents/7f3a91c2d4e5.docs docs "Running bash"
  ;;
scout)
  screen '\033[1mpi\033[0m  \033[2m~/Developer/nimbus-web\033[0m\n\n\033[2m> where is the theme header styled?\033[0m\n\nI sent a scout to look through the theme for the header rules.\n\n  \033[36m●\033[0m scout  grep\n'
  root working "Waiting for scout"
  rec working subagents-fg/b81e44a09c13.0 scout "Running grep"
  ;;
blocked)
  screen '\033[1mpi\033[0m  \033[2m~/Developer/ledger\033[0m\n\n\033[2m> fix the rounding of negative cents\033[0m\n\nA worker is changing `round_cents()`. It needs to know which mode you\nwant for half cents.\n\n  \033[33m?\033[0m worker  \033[1mwaiting for a reply\033[0m\n'
  root working "Waiting for worker"
  rec blocked subagents/c42d9e17a8b0 worker "Waiting for a reply" question
  ;;
done)
  screen '\033[1mpi\033[0m  \033[2m~/Developer/herdr-app\033[0m\n\n\033[2m> tidy the sidebar tests\033[0m\n\nDone: the tests share one helper now, and `npm test` passes.\n\n  \033[32m✓\033[0m 38 passed\n'
  root working "Tidying tests"
  sleep 6
  root idle "Done"
  ;;
idle)
  screen '\033[1mpi\033[0m  \033[2m~/Developer/quarry\033[0m\n\n\033[2m> export the table as parquet\033[0m\n\nThe export writes row groups of 64k rows. Ready for the next task.\n\n\033[2m>\033[0m \n'
  root idle "Ready"
  ;;
esac
exec sleep 100000
