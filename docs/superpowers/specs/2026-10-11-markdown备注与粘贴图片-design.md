# Weilanx Mind Map · Markdown 备注与粘贴图片

日期：2026-10-11
状态：已实现

## 目标

1. 点击节点上的备注图标，节点旁弹出备注窗口：默认是 Markdown 预览，点一下进入源码编辑，顶部有常用格式工具栏；点画布空白处关闭。
2. 备注窗口可以放大成沉浸式编辑（左源码、右预览）。
3. 备注里可以粘贴图片；画布上也可以粘贴图片，贴到选中节点里。
4. 图片存成 .wmind 旁边的资源文件夹里的文件，.wmind 里只记录相对路径。

## 文件格式

- `Topic` 新增可选字段 `image`：

  ```ts
  image?: { src: string; width?: number; height?: number }
  ```

  - `src`：相对 .wmind 文件所在目录的路径，统一用 `/` 分隔，例如 `产品规划.assets/img-20261011-084621.png`。
  - `width` / `height`：节点上显示的尺寸（px）。不写时按原图尺寸，宽度超过 240 时等比缩到 240。
- `note` 仍是 Markdown 字符串；备注里的图片写成 `![](产品规划.assets/xxx.png)`，同样是相对路径。
- 同步修改：`src/core/types.ts`、`schema/wmind.schema.json`、`skills/weilanx-mind-map/references/format.md`、`src/core/doc.ts` 校验（`image.src` 必须是非空字符串，宽高必须是正数）、`src/core/ops.ts`（`updateTopic` 支持 `image`，`image: undefined` 表示删除）。
- Markdown 导入导出（`src/core/markdown.ts`）：节点图片导出成标题下一行的 `![](src)`；导入时标题下紧跟的单独一行图片识别为节点图片。

## 图片落盘：宿主桥

图片文件由宿主写入，webview 只拿到相对路径。

### 消息

webview → 宿主：

```ts
{ type: "saveImage"; reqId: string; data: string /* base64 */; ext: "png" | "jpg" | "gif" | "webp" }
```

宿主 → webview：

```ts
{ type: "imageSaved"; reqId: string; src: string }        // 成功，src 为相对路径
{ type: "imageSaved"; reqId: string; error: string }      // 失败
```

`init` 消息新增 `baseUri: string`：webview 用它把相对路径拼成可显示的 URL（`resolveSrc(src) = baseUri + encodeURI(src)`）。

### 各宿主

- **文件命名**：`<导图文件名去扩展名>.assets/img-<yyyyMMdd-HHmmss>[-n].<ext>`，重名时加序号。目录不存在就创建。
- **VS Code**（`src/vscode/editor.ts`）：用 `vscode.workspace.fs` 写文件；`localResourceRoots` 加上文档所在目录；`baseUri = webview.asWebviewUri(文档所在目录) + "/"`；CSP 的 `img-src` 允许 `${webview.cspSource} data: blob:`。未保存的新文件（untitled）没有目录，返回 error。
- **Obsidian**（`src/obsidian/view.ts`）：用 `vault.createBinary` 写文件；`baseUri` 取 `vault.adapter.getResourcePath(文档所在目录)`，去掉 `?` 后面的时间戳参数再补一个 `/`（形如 `app://<id>/<绝对路径>/`）。如果实现时发现这样拼出的地址加载不了图片，就改为由 Obsidian 宿主直接实现 `resolveSrc`（画布和 Obsidian 视图在同一个窗口里，可以直接调用函数）。
- **浏览器预览**（`previewHost.ts`）：图片存在内存 `Map<src, blobUrl>`，`resolveSrc` 先查这个表，方便无头测试。

### 导出

- PNG / SVG 导出时，把节点上的 `<image>` 内联成 data URL（导出前 fetch 图片转 base64），否则导出的图里缺图。
- 图片加载失败时显示灰色占位框和一个“图片丢失”的小图标，节点尺寸保持不变。

## 备注弹窗（NotePopover）

新组件 `webview/src/NotePopover.tsx`，Markdown 渲染和工具栏逻辑放在 `webview/src/markdown.ts`。

### 打开与关闭

- 点击节点上的备注图标（`Canvas` 的 `note-icon` → `canvasApi.openNote`）打开。也可以从右键菜单的“编辑备注”或格式面板的“编辑备注”按钮打开；没有备注的节点打开后直接进入编辑态。
- 位置：贴在节点右侧，间距 12px，尺寸约 360×420，和画布可见区域做边界约束；右侧放不下就放左侧，上下不够就向内推。画布平移或缩放时跟着节点移动。
- 关闭：点击画布空白处、按 Esc（编辑态下第一次 Esc 先回到预览，第二次关闭）、选中其他节点、节点被删除。点击弹窗内部不会关闭。
- 同一时间只有一个备注弹窗。

### 预览态

- 用 `marked` 渲染（新增运行时依赖，约 40KB），开启 GFM：表格、任务列表、删除线。
- 输出的 HTML 做白名单清洗：去掉 `<script>`、`<iframe>`、`on*` 属性和 `javascript:` 链接。
- 图片 `src` 是相对路径时用 `resolveSrc` 转换。链接点击后走现有的 `openLink`。
- 备注为空时显示占位文字“点击添加备注”。
- 样式跟随画布主题：浅色和深色主题下都可读。

### 编辑态

- 点击预览区进入编辑态：变成源码 `<textarea>`，光标放在末尾，顶部出现工具栏。
- 工具栏：加粗、斜体、删除线、标题（H1 / H2 / H3 循环）、无序列表、有序列表、任务列表、引用、行内代码、代码块、链接、图片（从本地选择文件，走同一条保存流程）。
- 快捷键：⌘/Ctrl+B 加粗，⌘/Ctrl+I 斜体，⌘/Ctrl+K 链接。编辑态下画布快捷键不响应（沿用现有输入框判断）。
- 格式化规则：有选中文字时包裹或给选中的行加前缀；没有选中时插入占位并选中占位文字（例如 `**加粗文字**`）；再点一次已包裹的内容会取消包裹。
- 提交：失焦、Esc、关闭弹窗时，如果内容有变化，就调用 `ops.updateTopic(d, id, { note })` 写入，算作一步撤销；全是空白时删除 `note`。输入过程中不写文档。

### 粘贴图片

- 在 textarea 里粘贴时，剪贴板有图片就阻止默认行为，在光标处插入 `![](上传中-<reqId>)`，宿主返回后替换成 `![](真实路径)`；失败时删掉占位，并通过 `notify` 提示。
- 剪贴板只有文字时按普通粘贴处理。

### 沉浸式放大

- 弹窗右上角有放大按钮，点击后弹窗铺满画布区域（不盖住顶部工具栏），左边源码、右边实时预览，两侧滚动大致同步（按滚动比例）。
- 再点一次按钮或按 Esc 退出，回到原来的弹窗。沉浸模式下点画布空白处不关闭（看不到画布）。

### 格式面板

- `FormatPanel` 里原来的备注多行输入框，换成一段最多 3 行的纯文本摘要，加一个“编辑备注”按钮，点击后打开备注弹窗。避免两处同时编辑。

## 画布粘贴图片

- 扩展 `App.tsx` 现有的 `onPaste`：剪贴板里有图片文件时优先处理图片，否则走原来的文字和节点粘贴逻辑。
  - 选中了节点：保存图片后设置第一个选中节点的 `image`（已有图片就替换），只算一步撤销。
  - 没有选中节点：在中心主题下新建一个文字为空的子主题，带上这张图片，并选中它。
  - 正在编辑节点文字时不处理图片粘贴。
- 图片的原始尺寸在保存前用 `createImageBitmap` 读出，写入时按 240 宽度上限算好 `width` / `height`。

### 绘制

- `measure.ts`：节点内容区在文字上方加一块图片区域，宽度为 `image.width`，节点宽度取图片宽和文字宽中较大的一个；图片和文字之间间距 6px。只有图片、没有文字的节点不显示文字行。测量缓存的 key 加上图片尺寸。
- `TopicNode.tsx`：用 SVG `<image href={resolveSrc(src)} preserveAspectRatio="xMidYMid meet">` 渲染，带圆角裁剪。手绘画法下图片保持原样，不做抖动。
- 选中单个带图节点时，图片右下角显示缩放手柄（`.wm-ui` 元素，不进导出）。拖拽时按原始比例缩放，最小宽度 40，最大 800；松手后写入 `width` / `height`，算一步撤销。
- 右键菜单和格式面板增加“移除图片”。只删除节点上的引用，不删除磁盘上的文件。

## 国际化

`i18n.ts` 新增中英文文案：编辑备注、点击添加备注、工具栏各按钮提示、放大和还原、移除图片、图片保存失败、图片丢失、未保存文件不能粘贴图片。

## 测试

- 单测（`test/`）：`image` 字段的 `updateTopic`、校验（合法、缺 src、宽高非法）、Markdown 往返（节点图片、备注图片）；`markdown.ts` 的格式化函数（包裹、取消包裹、行前缀、占位插入）；HTML 清洗。
- 无头浏览器（playwright-cli，预览模式 `npm run dev:web`）：
  - 点备注图标弹出窗口，点空白处关闭，Esc 行为符合上面的规则；
  - 预览和编辑切换，工具栏加粗后内容正确，撤销能回到修改前；
  - 沉浸模式进入和退出；
  - 模拟剪贴板粘贴图片：备注里插入图片并能显示，画布上贴到选中节点并显示，拖动手柄能缩放；
  - 导出 PNG 时图片在图里。
- `npm run typecheck` 和 `npm test` 通过。

## 不做

图片裁剪、拖拽文件进画布、清理不再被引用的图片文件、所见即所得编辑、备注里的数学公式和 Mermaid 图。
