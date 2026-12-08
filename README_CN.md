# @ffhub/n8n-nodes-ffhub

> npm 包名：**`@ffhub/n8n-nodes-ffhub`**（带 scope，在 n8n 里要原样输入）

[English](README.md) | 中文

这是 [FFHub](https://ffhub.io) 的 n8n 社区节点 - 云端 FFmpeg 转码服务。

[FFHub](https://ffhub.io) 让你无需管理服务器即可在云端运行 FFmpeg 命令。只需提交 FFmpeg 命令，即可通过 URL 获取输出文件。

[n8n](https://n8n.io/) 是一个 [fair-code 许可](https://docs.n8n.io/reference/license/) 的工作流自动化平台。

## 安装

参考 n8n 社区节点的 [安装指南](https://docs.n8n.io/integrations/community-nodes/installation/)。

在自托管 n8n 里进入 **Settings → Community Nodes → Install**，填写完整的带 scope 包名：

```
@ffhub/n8n-nodes-ffhub
```

也可以手动安装：

```bash
npm install @ffhub/n8n-nodes-ffhub
```

## 跑通第一个工作流

1. 从[图片与配音合成视频教程](https://ffhub.io/zh/blog/n8n-ai-image-audio-to-video-ffmpeg)复制工作流 JSON，粘贴到自托管 n8n 的画布上。模板已填好示例素材地址。
2. 用 [FFHub API Key](https://ffhub.io/zh/dashboard/api-keys) 创建 **FFHub API** 凭证，在 **FFHub Create Task** 和 **FFHub Wait for Completion** 两个节点里选中它。
3. 运行工作流，打开 **Download Output MP4** 节点，从二进制输出下载竖屏视频。渲染失败时，**Stop and Error** 会显示任务的错误信息。

在 **n8n Cloud** 上，可以用内置的 **HTTP Request** 节点提交任务、轮询结果。[集成指南](https://ffhub.io/zh/docs/n8n-integration)列出了接口和鉴权方式。

## 支持的操作

| 操作 | 说明 |
|------|------|
| **Create Task** | 创建新的 FFmpeg 转码任务 |
| **Get Task** | 获取任务状态和结果 |
| **List Tasks** | 列出所有任务，支持筛选 |
| **Wait for Completion** | 轮询等待任务完成或失败 |

**List Tasks** 默认返回最多 50 个任务。可以调大 **Limit**，也可以打开 **Return All** 取回全部分页。**Filters → Status** 对每一页生效。输出中的 `total` 是符合条件的总数，`tasks` 是这次取回的任务。

**Wait for Completion** 默认每 5 秒查询一次，最多等待 600 秒。在 **Options** 里可以设置轮询间隔（至少 1 秒）和超时（1–3600 秒）。超时会结束工作流的等待，FFHub 上的任务仍可继续运行。

从 npm 包 1.1.0 起，新添加的节点使用版本 2。已有版本 1 节点继续读取原来的列表筛选和等待参数。如果旧工作流将超时设为 0 表示无限等待，请在运行前改为 1–3600 秒。

### Create Task 的 Options

**Create Task** 下有一个 **Options** 折叠项（点 *Add Option* 展开），包含两个选项：

| 选项 | 请求字段 | 说明 |
|------|----------|------|
| **Webhook URL** | `webhook` | 任务结束后回调的地址。这是唯一能免掉轮询的方式。 |
| **Include Metadata** | `with_metadata` | 输出文件带上 ffprobe 元信息 |

#### 回调请求体

任务进入终态后，FFHub 会向你填的 Webhook URL 发一个 `POST`，JSON 正文如下。
注意业务字段都在 `data` 里，**不在顶层**：

```json
{
  "event_id": "01J8X...",
  "type": "task.succeeded",
  "created_at": "2026-01-01T12:00:05Z",
  "data": {
    "task_id": "01J8X...",
    "status": "succeeded",
    "progress": 100,
    "outputs": [
      { "url": "https://storage.ffhub.io/...", "filename": "output.mp4", "size": 1048576 }
    ],
    "error": "",
    "created_at": "2026-01-01T12:00:00Z",
    "finished_at": "2026-01-01T12:00:05Z"
  }
}
```

- `type` 只有 `task.succeeded` 和 `task.failed` 两种
- 失败时失败原因在 `data.error`，`data.outputs` 是 `[]`
- 在 n8n 里取输出地址的表达式形如 `{{ $json.body.data.outputs[0].url }}`

## 认证配置

使用此节点需要 FFHub API Key：

1. 在 [ffhub.io](https://ffhub.io) 注册账号
2. 进入 Dashboard → API Keys
3. 创建新的 API Key
4. 在 n8n 凭据中使用此 Key

## 使用示例

### 视频压缩

```
FFmpeg Command:
ffmpeg -i https://storage.ffhub.io/Sample_Video_File_100MB.mp4 -c:v libx264 -preset fast output.mp3
```

### 格式转换

```
FFmpeg Command:
ffmpeg -i https://storage.ffhub.io/Sample_Video_File_100MB.mp4 -c:v libx264 -c:a aac output.webm
```

### 提取音频

```
FFmpeg Command:
ffmpeg -i https://example.com/video.mp4 -vn -c:a libmp3lame audio.mp3
```

### 生成缩略图

```
FFmpeg Command:
ffmpeg -i https://example.com/video.mp4 -ss 00:00:05 -vframes 1 thumbnail.jpg
```

### 典型工作流

#### A. 轮询（单个工作流）

1. **Create Task** - 提交 FFmpeg 命令
2. **Wait for Completion** - 等待任务完成
3. **使用输出** - 输出中包含处理后文件的 URL

轮询期间工作流一直占着执行不放，适合耗时短的任务。

#### B. Webhook 回调（免轮询）

耗时长的任务建议拆成两个工作流，谁都不用干等：

1. 工作流 B：加一个 n8n 自带的 **Webhook** 节点（方法选 `POST`），复制它的 Production URL
2. 工作流 A：**FFHub → Create Task**，把 *Options → Webhook URL* 填成上面这个地址，提交完就结束
3. FFHub 回调时工作流 B 被触发：按 `{{ $json.body.type }}`
   （`task.succeeded` / `task.failed`）分支，输出文件在 `{{ $json.body.data.outputs }}`

注意 n8n 的 Webhook 地址必须是公网能访问到的。

## 兼容性

- n8n 版本: 1.0.0+
- Node.js 版本: 18.0.0+

## 相关资源

- [FFHub 文档](https://ffhub.io/docs)
- [FFHub n8n 集成指南](https://ffhub.io/docs/n8n-integration)
- [n8n 社区节点](https://docs.n8n.io/integrations/community-nodes/)

## 许可证

[MIT](LICENSE)
