#!/bin/sh
set -eu
umask 077
label=local.agent-alcove.review-factory
domain="gui/$(id -u)"
source_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
home="$HOME/.local/state/alcove-review-factory"
agent="$HOME/Library/LaunchAgents/$label.plist"
node=$(command -v node)
test "$(uname -s)" = Darwin
"$node" -e 'const [major,minor]=process.versions.node.split(".").map(Number); if(major<24 || (major===24 && minor<2))throw Error("Node 24.2+ required")'
if test -e "$agent" || test -e "$home"; then
  echo "Existing installation found. See the upgrade instructions in README.md." >&2
  exit 1
fi
mkdir -p "$home/app" "$home/checklists" "$home/packages/shared/src" "$HOME/Library/LaunchAgents"
for file in myWorkExclusions stripJsonExtensions; do
  cp "$source_dir/../packages/shared/src/$file.ts" "$home/packages/shared/src/"
done
for file in service store coordinator bitbucket pair learning cli; do
  cp "$source_dir/$file.mjs" "$home/app/"
done
cp "$source_dir/SENIOR_REVIEW.md" "$home/app/"
cp "$source_dir/service.env.example" "$home/service.env"
plutil -create xml1 "$agent"
plutil -insert Label -string "$label" "$agent"
plutil -insert ProgramArguments -json '[]' "$agent"
plutil -insert ProgramArguments.0 -string "$node" "$agent"
plutil -insert ProgramArguments.1 -string "$home/app/service.mjs" "$agent"
plutil -insert EnvironmentVariables -json '{}' "$agent"
plutil -insert EnvironmentVariables.PATH -string "$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin" "$agent"
plutil -insert RunAtLoad -bool true "$agent"
plutil -insert KeepAlive -bool true "$agent"
plutil -insert ThrottleInterval -integer 30 "$agent"
plutil -lint "$agent"
launchctl bootstrap "$domain" "$agent"
