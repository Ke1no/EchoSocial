# EchoSocial 项目二启动指南

## 本机运行

Windows 下双击项目根目录的 `Start-EchoSocial.cmd`。首次运行需要 Node.js 24 和可用的 npm 网络。如果本机已经装好依赖，启动脚本会直接打开 [项目首页](http://127.0.0.1:3002)。请保留终端窗口，结束时按 Ctrl+C。

在 [运行状态](http://127.0.0.1:3002/backend/health) 查看 `mode` 字段。

| 显示值 | 当前后端 | 保存位置 |
| --- | --- | --- |
| `local` | 课程版 Go | `backend/data` |
| `preview` | Node.js 和 SQLite 本机预览 | `.preview-data` |
| `cloud` | Go、Elasticsearch 和 Cloud Storage | 配置的云项目 |

安装 Go 1.25 或以上版本后，重启脚本会优先编译 Go 服务。也可以把该版本 GitHub Actions 生成的 Windows 程序解压为 `.local/echosocial.exe`。不同后端的数据独立保存，切换后需要在对应后端注册或登录。要继续使用预览数据，在项目根目录运行 `node scripts/start.mjs --preview`。

## 三分钟演示

1. 打开 Discover，按 Caption 搜索 `bloom`，再切换到 Creator 搜索 `mika.studio`。点击作者名也能查看作品。
2. 点击 Sign in，再选 Create an account。用户名支持 3 到 32 个英文字母、数字、下划线、点和连字符。密码至少 8 位。两次输入不一致时浏览器不会发出注册请求。
3. 点击 Create，上传不超过 20 MiB 的图片或视频并填写说明。第一行会作为标题。发布后刷新，点击自己的作品，先取消删除，再确认删除。其他账号没有删除权限。
4. 点击书签保存作品，点导航栏书签查看收藏。收藏保存在当前浏览器。访客登录有效期两小时，退出后无法再管理之前发布的作品。
5. AI Studio 可以用文字生成图片，也可以上传参考图进行编辑。点击 Use in post 后仍要确认发布。Assistant 会显示它搜过的关键词、找到的原帖和建议文案。

## 启用 AI 和云服务

本机浏览、注册、发帖和搜索不需要云账号。若要使用真实模型，将 `frontend/.env.example` 复制为 `frontend/.env.local`，在本机设置 `OPENAI_API_KEY` 和可用的模型名，再重启服务。配置密钥后，使用正式账号调用模型会产生费用。访客不能使用付费功能。

需要部署时阅读 [CLOUD.md](CLOUD.md) 和 [ARCHITECTURE.md](ARCHITECTURE.md)。项目没有附带云端账号、私钥或自动开通付费资源的脚本。
