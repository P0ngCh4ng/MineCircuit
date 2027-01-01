# 主要な工業系 Modpack に対応する計画

作成日: 2027-01-01

目的：主要な工業系 Modpack を、Forge・NeoForge・Fabric のどれでも読み込み、設計図を作って計算できるようにする（2027-01-01 の利用者の希望）。1 つの Modpack に対応する手順は [version-support.md](version-support.md)。この書類は、どの組み合わせを、どの順で使えるようにするかを決める。順番は案で、利用者はまだ決めていない。

## 考え方

Modpack ごとに作ると、終わらない。次の 3 つに分け、作ったものを使い回す。

1. **土台**：Minecraft の版とローダーの組み合わせごとに 1 回作る。jar・レシピ・設計図の読み方と、ゲームと比べるサーバー。
2. **Mod**：Mod と版ごとに 1 回作る。規則・計算・試験台。同じ Mod は、どの Modpack でも使う。
3. **Modpack**：設定とスクリプトの違いだけを見る（`/support-modpack`）。

## 組み合わせと、今の状態

| Minecraft・ローダー | 主な Modpack | サーバー | 試験台 |
| --- | --- | --- | --- |
| 1.18.2 Fabric | Create: Astral | ある | 全部の Mod |
| 1.21.1 NeoForge | All the Mods 10、FTB StoneBlock 4 | ある | Create だけ |
| 1.20.1 Forge | Monifactory、TerraFirmaGreg-Modern、Star Technology、All the Mods 9 | ある（Forge 47.1 まで） | Create が動く。違いが残る |
| 1.18.2 Forge | CABIN | 通信の許可が要る | ない |
| 1.19.2 Forge | まだ調べていない | 通信の許可が要る | ない |
| 1.16.5 Forge | Create: Above and Beyond | 通信の許可と Java 8 が要る | ない |
| 1.12.2 Forge | Nomifactory、Supersymmetry、Divine Journey 2 | 同上 | ない |
| 1.7.10 Forge | GT New Horizons | 同上 | ない |

Modpack の版とローダーは、2027-01-01 に配布元のリポジトリ（Monifactory・Nomifactory・Supersymmetry・Divine Journey 2・CABIN・TerraFirmaGreg-Modern）か [ModDex の一覧](https://moddex.gg/modpacks/automation-processing)で見た。All the Mods 9 は、ほかの資料で確かめていない。

Forge 1.20.1 の Modpack は、47.4 の Forge を使っている（Monifactory は 47.4.28、TerraFirmaGreg-Modern は 47.4.13）。今のサーバーは 47.1 なので、この版を要る Mod は起動しない。実物の比較には、Forge の配布元が要る。

## 1.12.2 より前

土台の作りが大きく違う。ほかの組み合わせと同じ手順では進められない。

- 1.13 で、ブロックの ID と状態の決まりが変わった。今の読み込みは、1.18.2 と 1.21.1 の設計図でしか確かめていない。
- 1.7.10 には、ストラクチャーブロックの `.nbt` がない。ほかの形の設計図を読む機能が要る。
- Create は 1.12.2 と 1.7.10 にない。計算は GregTech などを新しく作る。

## 順番（案）

1. **1.20.1 Forge の土台**。工業系の Modpack が多い。Create の試験台の違いをなくす。
2. **多くの Modpack に入っている Mod**：Mekanism、Applied Energistics 2、GregTech CEu Modern、Immersive Engineering、Industrial Foregoing、Powah。1.20.1 Forge と 1.21.1 NeoForge の両方に版がある（Modrinth で見た）。Mekanism・GregTech・Industrial Foregoing・Powah は公開ライセンス。ほかの 2 つは、LICENSE の本文を見てから決める。
3. **1.20.1 Forge の Modpack を 1 つ、最後まで通す**。
4. **1.21.1 NeoForge**：2 の Mod を使い回す。
5. **1.19.2・1.18.2・1.16.5 の Forge**。
6. **1.12.2 と 1.7.10**：別に設計する。

## Forge 1.20.1 で試した結果（2027-01-01）

Create 6.0.8 のサーバーは起動し、今ある試験台 131 個を置いて比べられた（`servers.json` の `forge-1.20.1`）。

- 回転と応力：値 1,636 個のうち、違い 47 個。蒸気エンジンとチェーンコンベア。
- 物：入れ物 682 個のうち、違い 113 個。液体・フィルター・醸造・組み立てレシピなど。

試験台は 1.18.2 の Fabric か 1.21.1 の形で生データを書く。1.20.1 の Forge が保存する形とは違う所がある。計算の誤りか、試験台の書き方の違いかは、まだ分けていない。この結果で「対応した」とは言えない。
