# OpenClaw LINE WORKS Bridge

LINE WORKS ↔ OpenClaw の双方向ブリッジ。  
OpenClaw の LINE チャネルプラグインを **そのまま** 活用し、**Fake LINE API 方式** で LINE WORKS と接続します。

## アーキテクチャ

```
LINE WORKS App                          OpenClaw Gateway
     │                                       │
     │  Webhook (message)                    │
     ▼                                       │
┌──────────────────────────────────────────────────┐
│              lineworks-bridge                     │
│                                                  │
│  ┌─────────────┐      ┌──────────────────┐      │
│  │  Inbound    │      │  Outbound        │      │
│  │  :18800     │      │  (Fake LINE API) │      │
│  │             │      │  :18801          │      │
│  │  LW webhook │      │  api.line.me     │      │
│  │  → LINE fmt │      │  reply/push →    │      │
│  │  → Gateway  │      │  LW API send     │      │
│  └─────────────┘      ├──────────────────┤      │
│                       │  Data API        │      │
│                       │  :18802          │      │
│                       │  api-data.line.me│      │
│                       │  media proxy     │      │
│                       └──────────────────┘      │
└──────────────────────────────────────────────────┘
     │                                       ▲
     │  LINE WORKS Bot API                   │
     │  (送信/ファイルUL)                     │  /line/webhook
     ▼                                       │
LINE WORKS Platform                    OpenClaw LINE Plugin
```

### 仕組み

1. **Inbound** (LINE WORKS → OpenClaw): LINE WORKS Webhook を受信し、LINE Messaging API 形式に変換して OpenClaw Gateway に転送
2. **Outbound** (OpenClaw → LINE WORKS): OpenClaw の LINE SDK が `api.line.me` に送るリクエストを `/etc/hosts` + Caddy でインターセプトし、LINE WORKS Bot API で送信
3. **Data API**: `api-data.line.me` の画像/ファイル配信をプロキシ

## 前提条件

- Node.js >= 20
- LINE WORKS Developer Console でボット作成済み
- OpenClaw Gateway が稼働中（LINE チャネル設定済み）
- Caddy（またはリバースプロキシ）で `api.line.me` / `api-data.line.me` をブリッジにルーティング
- `/etc/hosts` で LINE API ドメインをローカルに向ける

## セットアップ

### 1. クローン & インストール

```bash
git clone https://github.com/phssakaigawa/lineworks-bridge.git
cd lineworks-bridge
npm install
```

### 2. 環境変数

```bash
cp .env.example .env
# .env を編集して LINE WORKS の認証情報を設定
```

### 3. /etc/hosts の設定

```
127.0.0.1  api.line.me
127.0.0.1  api-data.line.me
```

### 4. Caddy の設定例

```caddyfile
api.line.me {
    tls internal
    reverse_proxy 127.0.0.1:18801
}

api-data.line.me {
    tls internal
    reverse_proxy 127.0.0.1:18802
}
```

### 5. OpenClaw LINE チャネル設定

OpenClaw の LINE チャネル設定で `LINE_CHANNEL_SECRET` に `.env` の `LINE_CHANNEL_SECRET` と同じ値を設定。  
（実際の LINE Channel Secret ではなく、ブリッジとの共有シークレット）

### 6. 起動

```bash
npm start
```

## 主な機能

- **テキストメッセージ**: 双方向送受信
- **画像**: LINE WORKS → OpenClaw（ダウンロード＆プロキシ）、OpenClaw → LINE WORKS
- **ファイル送信**: OpenClaw → LINE WORKS（Bot Attachments API 経由）
- **PDF テキスト抽出**: PDF 添付を `pdftotext` でテキスト化して送信
- **コードブロック変換**: Markdown コードブロックを LINE WORKS 向けに整形（━━ lang ━━ 形式）
- **テーブル変換**: Markdown テーブルを箇条書きに変換
- **グループチャット**: チャネル（グループ）メッセージ対応
- **アクセス制御**: 役職名 or ユーザーID ベースの利用制限
- **受信確認**: 👀 絵文字で受信確認を自動送信

## 環境変数一覧

| 変数名 | 説明 |
|--------|------|
| `LINEWORKS_CLIENT_ID` | LINE WORKS Developer Console の Client ID |
| `LINEWORKS_CLIENT_SECRET` | Client Secret |
| `LINEWORKS_SERVICE_ACCOUNT_ID` | Service Account ID |
| `LINEWORKS_PRIVATE_KEY_PATH` | 秘密鍵ファイルのパス（デフォルト: `./private_key.pem`） |
| `LINEWORKS_BOT_ID` | Bot ID |
| `LINEWORKS_BOT_SECRET` | Bot Secret（Webhook 署名検証用） |
| `LINE_CHANNEL_SECRET` | OpenClaw との共有シークレット |
| `OPENCLAW_GATEWAY_URL` | OpenClaw Gateway URL（デフォルト: `http://127.0.0.1:18789`） |
| `INBOUND_PORT` | Inbound サーバーポート（デフォルト: 18800） |
| `OUTBOUND_PORT` | Outbound サーバーポート（デフォルト: 18801） |
| `DATA_API_PORT` | Data API サーバーポート（デフォルト: 18802） |
| `ALLOWED_TITLES` | 許可する役職名（カンマ区切り、空=全員許可） |
| `ALLOWED_USER_IDS` | 許可するユーザーID（カンマ区切り） |

## ライセンス

MIT
