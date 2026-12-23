/** 補完候補に出すサブコマンド（bash / PowerShell で共有） */
const SUBCOMMANDS =
  "init list completions doctor glaze update ps stop logs docs";

/** 補完候補に出すフラグ（bash / PowerShell で共有） */
const FLAGS =
  "--help --dry-run --explain --watch --keep-going --quiet --no-summary --verbose --no-color --check --force --yes -y -l --daemon -d --all --follow -f -n --graph --graph=mermaid --graph=dot";

/** `bake completions <shell>` が受け付けるシェル名と、その補完スクリプトの生成関数 */
export const COMPLETION_GENERATORS: ReadonlyMap<string, () => string> = new Map(
  [
    ["zsh", generateZshCompletion],
    ["bash", generateBashCompletion],
    ["fish", generateFishCompletion],
    ["powershell", generatePowerShellCompletion],
  ],
);

const SHELLS = [...COMPLETION_GENERATORS.keys()].join(" ");

export function generateZshCompletion(): string {
  return `#compdef bake

_bake() {
  local -a subcommands tasks

  subcommands=(
    'init:Bakefile.ts を初期化する'
    'list:タスク一覧を表示する'
    'completions:シェル補完スクリプトを出力する'
    'doctor:Bakefile.ts を検証する'
    'glaze:Bakefile.ts を整形する'
    'update:bake を最新リリースへ更新する'
    'ps:起動中のデーモン一覧を表示する'
    'stop:デーモンを停止する'
    'logs:デーモンのログを表示する'
    'docs:AI エージェント向けガイドを表示する'
  )

  tasks=("\${(@f)$(bake __complete tasks 2>/dev/null)}")

  _arguments -C \\
    '--help[ヘルプを表示]' \\
    '--dry-run[実行計画を表示（タスクは実行しない）]' \\
    '--explain[タスク詳細と依存を表示]' \\
    '--watch[ファイル変更を監視して自動再実行]' \\
    '--keep-going[失敗しても続行]' \\
    '--quiet[タスク出力を抑制]' \\
    '--no-summary[サマリー出力を抑制]' \\
    '--verbose[詳細ログを表示]' \\
    '--no-color[カラー出力を無効化]' \\
    '--graph[依存グラフを出力（既定は mermaid 形式）]' \\
    '--graph=mermaid[依存グラフを mermaid 形式で出力]' \\
    '--graph=dot[依存グラフを dot 形式で出力]' \\
    '--check[glaze/update: 書き換えずに確認のみ]' \\
    '--force[update: 最新でも再インストール]' \\
    '--yes[確認プロンプトをスキップ]' \\
    '-y[確認プロンプトをスキップ]' \\
    '-l[タスク一覧を表示]' \\
    '--daemon[タスクをバックグラウンドのデーモンとして起動]' \\
    '-d[タスクをバックグラウンドのデーモンとして起動]' \\
    '--all[stop: 全デーモンを停止]' \\
    '--follow[logs: ログを追従表示]' \\
    '-f[logs: ログを追従表示]' \\
    '-n[logs: 表示行数]' \\
    '1: :->first' \\
    '*: :->rest'

  case "$state" in
    first|rest)
      _describe 'subcommand' subcommands
      [[ \${#tasks[@]} -gt 0 ]] && _describe 'task' tasks
      ;;
  esac
}

_bake "$@"
`;
}

export function generateBashCompletion(): string {
  return `_bake() {
  local cur prev
  COMPREPLY=()
  cur="\${COMP_WORDS[COMP_CWORD]}"
  prev="\${COMP_WORDS[COMP_CWORD-1]}"

  local subcommands="${SUBCOMMANDS}"
  local flags="${FLAGS}"

  if [[ "$prev" == "completions" ]]; then
    COMPREPLY=($(compgen -W "${SHELLS}" -- "$cur"))
    return 0
  fi

  local tasks
  tasks=$(bake __complete tasks 2>/dev/null)

  COMPREPLY=($(compgen -W "$subcommands $flags $tasks" -- "$cur"))
}

complete -F _bake bake
`;
}

export function generateFishCompletion(): string {
  return `# bake の fish 補完スクリプト

complete -c bake -e

complete -c bake -f -n 'not __fish_seen_subcommand_from init list completions doctor glaze update ps stop logs docs' -a 'init' -d 'Bakefile.ts を初期化する'
complete -c bake -f -n 'not __fish_seen_subcommand_from init list completions doctor glaze update ps stop logs docs' -a 'list' -d 'タスク一覧を表示する'
complete -c bake -f -n 'not __fish_seen_subcommand_from init list completions doctor glaze update ps stop logs docs' -a 'completions' -d 'シェル補完スクリプトを出力する'
complete -c bake -f -n 'not __fish_seen_subcommand_from init list completions doctor glaze update ps stop logs docs' -a 'doctor' -d 'Bakefile.ts を検証する'
complete -c bake -f -n 'not __fish_seen_subcommand_from init list completions doctor glaze update ps stop logs docs' -a 'glaze' -d 'Bakefile.ts を整形する'
complete -c bake -f -n 'not __fish_seen_subcommand_from init list completions doctor glaze update ps stop logs docs' -a 'update' -d 'bake を最新リリースへ更新する'
complete -c bake -f -n 'not __fish_seen_subcommand_from init list completions doctor glaze update ps stop logs docs' -a 'ps' -d '起動中のデーモン一覧を表示する'
complete -c bake -f -n 'not __fish_seen_subcommand_from init list completions doctor glaze update ps stop logs docs' -a 'stop' -d 'デーモンを停止する'
complete -c bake -f -n 'not __fish_seen_subcommand_from init list completions doctor glaze update ps stop logs docs' -a 'logs' -d 'デーモンのログを表示する'
complete -c bake -f -n 'not __fish_seen_subcommand_from init list completions doctor glaze update ps stop logs docs' -a 'docs' -d 'AI エージェント向けガイドを表示する'
complete -c bake -f -n '__fish_seen_subcommand_from completions' -a '${SHELLS}'

complete -c bake -l help -d 'ヘルプを表示'
complete -c bake -l dry-run -d '実行計画を表示（タスクは実行しない）'
complete -c bake -l explain -d 'タスク詳細と依存を表示'
complete -c bake -l watch -d 'ファイル変更を監視して自動再実行'
complete -c bake -l keep-going -d '失敗しても続行'
complete -c bake -l quiet -d 'タスク出力を抑制'
complete -c bake -l no-summary -d 'サマリー出力を抑制'
complete -c bake -l verbose -d '詳細ログを表示'
complete -c bake -l no-color -d 'カラー出力を無効化'
complete -c bake -l graph -d '依存グラフを出力（既定は mermaid 形式）'
complete -c bake -f -a '--graph=mermaid' -d '依存グラフを mermaid 形式で出力'
complete -c bake -f -a '--graph=dot' -d '依存グラフを dot 形式で出力'
complete -c bake -l check -d 'glaze/update: 書き換えずに確認のみ'
complete -c bake -l force -d 'update: 最新でも再インストール'
complete -c bake -l yes -d '確認プロンプトをスキップ'
complete -c bake -s y -d '確認プロンプトをスキップ'
complete -c bake -s l -d 'タスク一覧を表示'
complete -c bake -l daemon -d 'タスクをバックグラウンドのデーモンとして起動'
complete -c bake -s d -d 'タスクをバックグラウンドのデーモンとして起動'
complete -c bake -l all -d 'stop: 全デーモンを停止'
complete -c bake -l follow -d 'logs: ログを追従表示'
complete -c bake -s f -d 'logs: ログを追従表示'
complete -c bake -s n -d 'logs: 表示行数'

complete -c bake -f -n 'not __fish_seen_subcommand_from init list completions doctor glaze update ps stop logs docs' -a '(bake __complete tasks 2>/dev/null)'
complete -c bake -f -n '__fish_seen_subcommand_from stop' -a '(bake __complete tasks 2>/dev/null)' -d 'タスク名'
complete -c bake -f -n '__fish_seen_subcommand_from logs' -a '(bake __complete tasks 2>/dev/null)' -d 'タスク名'
`;
}

/**
 * Windows PowerShell 5.1 と PowerShell 7 以降の両方で動く補完スクリプトを生成する。
 *
 * 5.1 は BOM なしファイルやネイティブコマンドの出力を UTF-8 として読まないため、
 * スクリプトは ASCII だけで書き、UTF-8 で届くタスク名は受け取る間だけ出力エンコーディングを切り替える。
 */
export function generatePowerShellCompletion(): string {
  return `Register-ArgumentCompleter -Native -CommandName bake -ScriptBlock {
  param([string]$wordToComplete, $commandAst, $cursorPosition)

  $previous = $commandAst.CommandElements |
    Where-Object { $_.Extent.EndOffset -lt $cursorPosition } |
    Select-Object -Last 1

  if ("$previous" -eq 'completions') {
    $candidates = -split '${SHELLS}'
  } else {
    $encoding = [Console]::OutputEncoding
    try {
      [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
      $tasks = @(bake __complete tasks 2>$null)
    } finally {
      [Console]::OutputEncoding = $encoding
    }
    $candidates = (-split '${SUBCOMMANDS} ${FLAGS}') + $tasks
  }

  $candidates |
    Where-Object { $_.StartsWith($wordToComplete, [StringComparison]::Ordinal) } |
    ForEach-Object {
      [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_)
    }
}
`;
}
