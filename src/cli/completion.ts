/**
 * Shell completion script generators for the OpenReview CLI.
 *
 * These produce static completion scripts for bash, zsh, and fish.
 * Users source or redirect the output to enable tab-completion.
 */

export function generateBashCompletion(): string {
  return `\
_openrev() {
  local cur prev words cword
  _init_completion || return

  local commands="review serve inspect completion"
  local review_flags="--staged --worktree --committed --all --base --format --cwd --severity --fail-on --quiet --verbose --no-color"
  local inspect_subcommands="config memory runs"
  local format_values="text json agent"
  local severity_values="critical high medium low nit"
  local shells="bash zsh fish"

  # Determine the command (first non-flag argument after openrev)
  local cmd=""
  local subcmd=""
  local i
  for (( i=1; i < cword; i++ )); do
    case "\${words[i]}" in
      -*)
        ;;
      review|serve|inspect|completion)
        cmd="\${words[i]}"
        # Look for subcommand
        for (( j=i+1; j < cword; j++ )); do
          case "\${words[j]}" in
            -*)
              ;;
            *)
              subcmd="\${words[j]}"
              break
              ;;
          esac
        done
        break
        ;;
    esac
  done

  case "\$cmd" in
    review)
      case "\$prev" in
        --format)
          COMPREPLY=( \$(compgen -W "\$format_values" -- "\$cur") )
          return
          ;;
        --severity|--fail-on)
          COMPREPLY=( \$(compgen -W "\$severity_values" -- "\$cur") )
          return
          ;;
        --base|--cwd)
          # Let bash handle file/ref completion
          return
          ;;
      esac
      COMPREPLY=( \$(compgen -W "\$review_flags" -- "\$cur") )
      return
      ;;
    inspect)
      if [[ -z "\$subcmd" ]]; then
        COMPREPLY=( \$(compgen -W "\$inspect_subcommands" -- "\$cur") )
        return
      fi
      return
      ;;
    completion)
      COMPREPLY=( \$(compgen -W "\$shells" -- "\$cur") )
      return
      ;;
    serve)
      return
      ;;
  esac

  COMPREPLY=( \$(compgen -W "\$commands" -- "\$cur") )
}

complete -F _openrev openrev
`;
}

export function generateZshCompletion(): string {
  return `\
#compdef openrev

_openrev() {
  local -a commands
  commands=(
    'review:Run a local review against repository changes'
    'serve:Start the OpenReview server'
    'inspect:Inspect runtime state'
    'completion:Print shell completion script'
  )

  local -a review_flags
  review_flags=(
    '--staged[Review staged changes]'
    '--worktree[Review unstaged worktree changes]'
    '--committed[Review committed changes relative to a base ref]'
    '--all[Review all tracked changes relative to a base ref]'
    '--base[Base ref to use for committed or all review modes]:ref:'
    '--format[Render review output as text, json, or agent]:format:(text json agent)'
    '--cwd[Run the review from a specific repository path]:path:_files -/'
    '--severity[Minimum severity to display]:level:(critical high medium low nit)'
    '--fail-on[Exit with code 1 at this severity or above]:level:(critical high medium low nit)'
    '--quiet[Suppress non-essential output]'
    '--verbose[Show detailed output]'
    '--no-color[Disable colored output]'
  )

  local -a inspect_subcommands
  inspect_subcommands=(
    'config:Show runtime configuration'
    'memory:Inspect review memory state'
    'runs:Inspect recent review runs'
  )

  local -a shells
  shells=(bash zsh fish)

  _arguments -C \\
    '1:command:->command' \\
    '*::arg:->args'

  case "\$state" in
    command)
      _describe -t commands 'openrev command' commands
      ;;
    args)
      case "\$words[1]" in
        review)
          _arguments "\$review_flags[@]"
          ;;
        inspect)
          _arguments -C '1:subcommand:->inspect_sub'
          case "\$state" in
            inspect_sub)
              _describe -t inspect_subcommands 'inspect subcommand' inspect_subcommands
              ;;
          esac
          ;;
        completion)
          _arguments '1:shell:(bash zsh fish)'
          ;;
      esac
      ;;
  esac
}

_openrev "\$@"
`;
}

export function generateFishCompletion(): string {
  return `\
# Fish completions for openrev

# Disable file completions by default
complete -c openrev -f

# Top-level commands
complete -c openrev -n '__fish_use_subcommand' -a review -d 'Run a local review against repository changes'
complete -c openrev -n '__fish_use_subcommand' -a serve -d 'Start the OpenReview server'
complete -c openrev -n '__fish_use_subcommand' -a inspect -d 'Inspect runtime state'
complete -c openrev -n '__fish_use_subcommand' -a completion -d 'Print shell completion script'

# review flags
complete -c openrev -n '__fish_seen_subcommand_from review' -l staged -d 'Review staged changes'
complete -c openrev -n '__fish_seen_subcommand_from review' -l worktree -d 'Review unstaged worktree changes'
complete -c openrev -n '__fish_seen_subcommand_from review' -l committed -d 'Review committed changes relative to a base ref'
complete -c openrev -n '__fish_seen_subcommand_from review' -l all -d 'Review all tracked changes relative to a base ref'
complete -c openrev -n '__fish_seen_subcommand_from review' -l base -r -d 'Base ref to use for committed or all review modes'
complete -c openrev -n '__fish_seen_subcommand_from review' -l format -r -a 'text json agent' -d 'Render review output format'
complete -c openrev -n '__fish_seen_subcommand_from review' -l cwd -r -F -d 'Run the review from a specific repository path'
complete -c openrev -n '__fish_seen_subcommand_from review' -l severity -r -a 'critical high medium low nit' -d 'Minimum severity to display'
complete -c openrev -n '__fish_seen_subcommand_from review' -l fail-on -r -a 'critical high medium low nit' -d 'Exit with code 1 at this severity or above'
complete -c openrev -n '__fish_seen_subcommand_from review' -l quiet -d 'Suppress non-essential output'
complete -c openrev -n '__fish_seen_subcommand_from review' -l verbose -d 'Show detailed output'
complete -c openrev -n '__fish_seen_subcommand_from review' -l no-color -d 'Disable colored output'

# inspect subcommands
complete -c openrev -n '__fish_seen_subcommand_from inspect; and not __fish_seen_subcommand_from config memory runs' -a config -d 'Show runtime configuration'
complete -c openrev -n '__fish_seen_subcommand_from inspect; and not __fish_seen_subcommand_from config memory runs' -a memory -d 'Inspect review memory state'
complete -c openrev -n '__fish_seen_subcommand_from inspect; and not __fish_seen_subcommand_from config memory runs' -a runs -d 'Inspect recent review runs'

# completion shells
complete -c openrev -n '__fish_seen_subcommand_from completion' -a 'bash zsh fish' -d 'Shell type'
`;
}
