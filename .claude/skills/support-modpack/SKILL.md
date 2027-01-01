---
name: support-modpack
description: Modpack の名前と版を渡されたとき、入っている全部の Mod を MineCircuit で計算できるようにし、終える基準を満たすまで進める。「◯◯の最新版に対応して」でも使う。
---

# Modpack 全体に対応する

渡された名前と版：$ARGUMENTS

先に docs/version-support.md を読む。決まりと基準はそこにある。ここには順番だけを書く。

1. 版を決める。「最新版」と言われたら、配っているページで版を調べ、番号を利用者に伝える。
2. 続きかどうかを見る。`node scripts/versionSupport/pack.mjs next "<名前と版>"` で進み具合が出たら、手順 5 へ。
3. 同じ Modpack の完了した版が `scripts/versionSupport/packs/` にあれば、新しい版のファイルを用意して `pack.mjs update` を動かす。配っている人のリポジトリ（packwiz）か、利用者の PC のフォルダを使う。計算する Mod の jar が変わっていたら、手順 4 へ。
4. なければ `pack.mjs start` を動かす。CurseForge だけにある Modpack は、利用者の PC のフォルダを読む許可をもらい、写しを `--folder` で渡す。
5. `next` が出した作業を 1 つ終えて、`sort`・`file`・`done`・`explain`・`license` のどれかで書く。終わりの番号（0）が出るまで繰り返す。
   - 確かめていないことを書かない。書くのは、PR・書類・数のどれかで示せることだけ。
   - 利用者への質問は、まとめて 1 回で聞く。待つ間は、ほかの作業を進める。
   - Mod を 1 つ終えるごとにコミットする。進み具合の .json と一覧も入れる。
6. 利用者に見てもらうのは、ほかが全部終わってから 1 回だけ。規則もブロックも変わっていなければ要らない。
7. `finish` を動かし、docs/verification.md「完了にした組」に書く。

取り寄せたもの（jar・ソース・設定）は、リポジトリの外に置く。
