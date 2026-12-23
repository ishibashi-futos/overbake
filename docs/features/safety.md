# 安全対策 — Bakefile.ts の信頼確認と `ctx.rm` の削除範囲

## Bakefile.ts の信頼確認

`Bakefile.ts` は読み込むだけでコードが実行されます。他のユーザーが用意・改変したコードを実行しないよう、
`bake` は見つけた `Bakefile.ts` とその親ディレクトリの所有者・権限を、読み込む前に確認します。

### 拒否する条件

次のいずれかに当てはまると、理由を表示して exit 2 で終了します。

| 対象 | 条件 | 表示される理由 | root で実行した場合 |
|---|---|---|---|
| `Bakefile.ts` | 所有者が実行ユーザーと異なる | `owned by uid X, expected Y` | 確認しない |
| `Bakefile.ts` | 誰でも書き込める（`o+w`） | `file is world-writable` | 拒否する |
| 親ディレクトリ | 所有者が実行ユーザーと異なる | `parent directory is owned by uid X, expected Y` | 確認しない |
| 親ディレクトリ | 誰でも書き込める（`o+w`）。ただし `/tmp` のような sticky bit 付きは許可 | `parent directory is world-writable` | 拒否する |

- グループの書き込み権限（`664` / `775` など）は許可します。
- 確認するのは `Bakefile.ts` と直接の親ディレクトリだけです。さらに上のディレクトリや、`Bakefile.ts` が `import` するファイルは確認しません。
- Windows では確認しません（WSL は Linux として扱われ、確認の対象です）。
- タスクの実行だけでなく、`list` / `doctor` / `ps` / `logs` / `stop` / `--help <task>` など、`Bakefile.ts` を探すコマンドすべてが対象です。シェル補完ではエラーを表示せず、タスク名の候補が出なくなります。
- `bake glaze` は `Bakefile.ts` を実行しませんが、`bun fmt` が `prettier.config.mjs` などの JavaScript の設定を実行するため、同じ確認の対象です。上位のディレクトリにある設定も読み込まれますが、その所有者・権限は確認しません。
- 確認を無効にするオプションはありません。

### 影響を受ける環境と対処法

まず、所有者・権限と実行ユーザーを確認します。

```bash
id -u
ls -ldn . Bakefile.ts   # 3 列目が所有者の uid
```

#### Docker イメージに `COPY` し、root 以外で実行する

`COPY` したファイルと `WORKDIR` が作るディレクトリは root 所有になるため、`USER` で切り替えたユーザーからは拒否されます。
**`COPY --chown` だけでは不十分です。** ファイルの所有者は変わっても、親ディレクトリが root 所有のまま残ります。
ディレクトリも実行ユーザーの所有で作成してください。

```dockerfile
RUN install -d -o app -g app /app
WORKDIR /app
COPY --chown=app:app . .
USER app
CMD ["bake", "build"]
```

#### ホストのディレクトリをコンテナへマウントする

Linux ではホスト側の uid がそのまま見えるため、コンテナの実行ユーザーと異なると拒否されます。
ホスト側の所有者と同じ uid で実行してください。

```bash
docker run --rm --user "$(id -u):$(id -g)" -v "$PWD:/app" -w /app <image> bake build
```

コンテナの root で実行した場合は所有者を確認しないため、そのまま動きます（作成されるファイルは root 所有になります）。

#### 別ユーザーが checkout したディレクトリで実行する（CI・共有サーバー）

checkout と `bake` を同じユーザーで実行するか、所有者を実行ユーザーに変更します。

```bash
sudo chown -R "$(id -u):$(id -g)" .
```

#### 誰でも書き込める権限になっている

`umask 000` の環境や `chmod 777` したディレクトリが該当します。root で実行しても拒否されます。

```bash
chmod o-w . Bakefile.ts
```

#### WSL から Windows 側のドライブ（`/mnt/c` など）を使う

既定のマウントでは、Windows ユーザーの権限が所有者・グループ・その他のすべてに同じ値で割り当てられます
（[Microsoft のドキュメント](https://learn.microsoft.com/en-us/windows/wsl/file-permissions)）。書き込めるファイルは
「誰でも書き込める」状態に見えるため、拒否されます。次のどちらかで対処してください。

- プロジェクトを WSL 側のファイルシステム（`~/` 以下など）に置く（推奨）
- [`/etc/wsl.conf`](https://learn.microsoft.com/en-us/windows/wsl/wsl-config) で `metadata` と `umask` を有効にし、
  Windows 側で `wsl --shutdown` を実行してから開き直す

  ```ini
  [automount]
  options = "metadata,umask=022"
  ```

## `ctx.rm` の削除範囲

`ctx.rm` が削除できるのは、プロジェクトルート（`Bakefile.ts` があるディレクトリ）の中だけです。
範囲外を指定すると、何も削除せずに `rm target must be inside project root: <path>` という例外を投げます。
`force: true` を付けても同じです。

| 指定 | 結果 |
|---|---|
| `rm("dist")` | 削除する |
| `rm(ctx.resolve("dist"))` など、ルート内を指す絶対パス | 削除する |
| `rm("../other")` / `rm("/tmp/cache")` | 例外 |
| `rm(".")`（ルート自身） | 例外 |
| `rm("..cache")` など、ルート直下の `..` で始まる名前 | 例外（ルート内でも削除できません） |

判定はパスの文字列だけで行い、**シンボリックリンクの先は確認しません**。`link` がルート外を指すとき、`rm("link")` はリンクだけを
削除しますが、`rm("link/file")` はルート外の実体を削除します。パスの組み立てミスによる誤削除を防ぐための確認であり、
タスクの権限を制限する仕組みではありません。

ルート外を意図して削除する場合は `node:fs/promises` の `rm` を使います。

```typescript
import { rm as removePath } from "node:fs/promises";

task("clean:cache", async () => {
  await removePath("/tmp/my-app-cache", { recursive: true, force: true });
});
```
