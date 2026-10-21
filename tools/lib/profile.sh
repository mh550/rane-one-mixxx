# Sourced by the dev-loop tools. profile_guard sets PROFILE to the dev Mixxx profile (MIXXX_DEV_PROFILE, default
# ~/.var/app/org.mixxx.Mixxx/dev-profile), resolved through symlinks; guard_path checks a path a tool is about to
# write. Both exit 3 when the path is Michael's real profile ~/.var/app/org.mixxx.Mixxx/.mixxx, inside it, or an
# ancestor of it, compared both as written and with symlinks resolved (D3, plan "Profile guard").
guard_path() {
  local real p r
  for real in "$(realpath -ms -- "$HOME/.var/app/org.mixxx.Mixxx/.mixxx")" \
              "$(realpath -m -- "$HOME/.var/app/org.mixxx.Mixxx/.mixxx")"; do
    for p in "$(realpath -ms -- "$1")" "$(realpath -m -- "$1")"; do
      r=${p%/}
      if [[ $p == "$real" || $p/ == "$real"/* || $real/ == "$r"/* ]]; then
        echo "refused: $1 is (or contains) the real Mixxx profile $real" >&2
        exit 3
      fi
    done
  done
}

profile_guard() {
  PROFILE=$(realpath -m -- "${MIXXX_DEV_PROFILE:-$HOME/.var/app/org.mixxx.Mixxx/dev-profile}")
  guard_path "${MIXXX_DEV_PROFILE:-$HOME/.var/app/org.mixxx.Mixxx/dev-profile}"
}
