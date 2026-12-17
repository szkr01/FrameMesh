# FrameMesh

回転動画・多視点画像の2Dアノテーションからカメラ角度推定・3D再構成を行い、三角形メッシュを構築・書き出しできるブラウザエディタです。

## 特徴

- 回転動画または複数画像からのフレーム抽出と自動特徴点追跡（Shi–Tomasi + Forward/Backward Lucas–Kanade）
- 多視点カメラ角度推定・バンドル調整（平行投影 / 透視投影・カメラ高・画像Y補正対応）
- 2D / 3D 同期ビューポート（Three.js + Canvas 2D、軸ギズモ、参照グループ、原点ミラー、矩形選択、法線表示・反転）
- IndexedDB によるブラウザ内プロジェクト自動保存と `.framemesh` ファイル入出力
- OBJ / glTF Binary (`.glb`) メッシュエクスポート

## 構成

```text
index.html                  # アプリケーションマークアップ
src/
├── main.ts                 # エントリーポイント・モジュール結線
├── types/                  # ドメインモデル・UI状態の型定義
├── core/                   # DOM非依存の純粋計算（数学・光学・カメラ推定・オプティカルフロー・OBJ/GLB生成）
├── state/                  # エディタ状態ストア・履歴管理・型付きDOM参照
├── storage/                # IndexedDB永続化・プロジェクト形式コーデック・画像/動画インポート
├── render/                 # 2Dビューポート・Three.js 3Dビューポート描画
├── ui/                     # UI同期・2D/3Dポインター入力・ダイアログ・ショートカット結線
└── styles/                 # テーマトークン・ベース・レイアウト・オーバーレイ・ダイアログ・レスポンシブCSS
tests/                      # コア計算モジュールの単体テスト
```

## 開発

```bash
npm install
npm run dev
```

### コマンド

- `npm run dev` — Vite 開発サーバーを起動
- `npm run typecheck` — TypeScript の型チェック (`tsc --noEmit`)
- `npm run test` — Vitest 単体テストを実行
- `npm run build` — 型チェックと本番ビルド (`dist/`)
- `npm run preview` — 本番ビルドをローカルプレビュー
