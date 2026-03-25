# BOSS 附件简历更新 PRD

## 1. 目标

把“BOSS 附件简历更新”流程描述成一份可被 AI 执行的页面定位规范。  
重点不是泛化 DOM 选择器，而是“页面区域 + 文案锚点 + 相对位置 + 误触排除”的组合定位方式。

结合现有代码和你提供的截图，本流程应被定义为：

1. 在 BOSS 全局顶栏点击 `简历` 入口，从职位页进入简历页。
2. 在简历页右侧 `附件管理` 卡片中，找到旧附件简历的目标文件行。
3. 点击该文件行最右侧的三点菜单。
4. 在弹出的行级菜单中点击 `删除`。
5. 在同一张 `附件管理` 卡片右上角点击 `+`。
6. 选择并上传新的简历文件。

## 2. 术语校正

用户口述中提到“简介”，但从实际页面截图看，右上角全局导航的真实文案是 `简历`。  
后续 AI 执行时必须以页面真实可见文案 `简历` 为准，不应按“简介”做文本匹配。

## 3. 与代码现状的对应关系

仓库中的首页/导航描述已经表达了“先删除旧附件，再上传新文件”的核心意图：

- [BossResumeSync.vue](f:\Git\geekgeekrun\packages\ui\src\renderer\src\page\MainLayout\BossResumeSync.vue) 将流程描述为“先删旧附件，再上传新文件”。
- [BossPart.vue](f:\Git\geekgeekrun\packages\ui\src\renderer\src\page\MainLayout\LeftNavBar\BossPart.vue) 将入口描述为“打开 Boss 简历中心的‘我的简历’ -> 如果存在旧附件简历，先执行删除 -> 选择本地 PDF / DOC / DOCX 简历文件并上传”。
- [BOSS_RESUME_SYNC_MAIN/index.ts](f:\Git\geekgeekrun\packages\ui\src\main\flow\BOSS_RESUME_SYNC_MAIN\index.ts) 当前实现更偏“通用按钮扫描”，能工作，但对真实页面结构的约束不够强。

这份 PRD 的目的，是把“通用点击”升级成“可验证、可回放、可减少误点”的页面元素规范。

## 4. 页面分解

### P1. 职位页/首页到简历页入口

![P1 入口示意图](./assets/boss-resume-sync/01-home-entry.svg)

**页面目标**

- 从 BOSS 顶部全局导航进入简历页。

**主锚点**

- 顶栏深色导航条。
- 右上角文本入口 `简历`。
- `简历` 位于 `消息` 右侧、头像左侧。

**点击规则**

- 必须点击顶栏右上角全局导航中的 `简历` 文本入口。
- 不要点击头像。
- 不要点击 `消息`。
- 不要点击通知红点或 `new` 标签。

**推荐定位表达**

- 文本锚点：`简历`
- 区域锚点：`header / top global nav / upper-right`
- 相对位置：`right of 消息`, `left of avatar`

**完成判定**

- URL 进入简历相关路径，优先匹配：
  - `https://www.zhipin.com/web/geek/resume`
  - 或其他 resume / my-resumes 页面
- 页面右侧出现 `附件管理` 卡片。

### P2. 简历页右侧附件管理卡片

![P2 附件管理卡片示意图](./assets/boss-resume-sync/02-resume-attachment-panel.svg)

**页面目标**

- 锁定右列 `附件管理` 卡片。
- 识别文件列表。
- 识别卡片右上角 `+` 上传入口。

**主锚点**

- 卡片标题：`附件管理`
- 卡片右上角：`+`
- 卡片内部文件区：`文件（n/3）`
- 文件行示例：`resume.pdf`

**结构特征**

- `附件管理` 位于页面右侧侧栏，而不是中间主内容区。
- `+` 位于 `附件管理` 卡片标题右侧上方，不在浏览器工具栏，也不在“导入已有简历/导出为附件简历”区域。
- 文件行由以下信息组成：
  - 文件图标
  - 文件名
  - 更新时间/大小
  - 最右侧三点菜单

**上传入口点击规则**

- 仅点击 `附件管理` 卡片头部右上角的 `+`。
- 不要点击主体区顶部的 `导入已有简历`。
- 不要点击 `预览`、`导出为附件简历`。

**推荐定位表达**

- 文本锚点：`附件管理`
- 区域锚点：`right sidebar card`
- 相对位置：`plus icon at top-right corner of 附件管理 card`

**完成判定**

- 出现文件选择控件、上传弹窗、或者可接收文件输入的上传入口。

### P3. 附件行三点菜单与删除动作

![P3 删除菜单示意图](./assets/boss-resume-sync/03-resume-delete-menu.svg)

**页面目标**

- 在旧附件简历对应文件行点击三点菜单。
- 在弹出菜单中点击 `删除`。

**主锚点**

- 父区域：`附件管理`
- 文件行文本：目标文件名，例如 `resume.pdf`
- 行尾菜单：三点按钮 `⋮`
- 弹出菜单中的动作项：`删除`

**文件行识别规则**

- 优先选中“待删除的旧附件简历”那一行。
- 如果业务明确给出文件名，则必须按文件名精确匹配。
- 如果业务未明确给出文件名，但页面存在多个附件，应先按“当前旧附件”策略选择：
  - 优先匹配默认旧文件名，如 `resume.pdf`
  - 若无明确名称，再选择附件管理列表第一条
  - 若存在“可同步”等状态标签，仅将其作为辅锚点，不单独作为主判据

**三点菜单点击规则**

- 点击目标文件行最右侧的三点按钮。
- 三点按钮必须和目标文件行在同一水平带内。
- 不要点击浏览器右上角菜单。
- 不要点击页面其他卡片的更多菜单。

**删除菜单点击规则**

- 只能在“三点菜单弹出层”中点击 `删除`。
- `删除` 必须属于该文件行的上下文菜单。
- 不要把页面其他弹窗中的 `删除`、浏览器下载面板、系统菜单当作目标。

**推荐定位表达**

- 父区域：`within 附件管理 card`
- 行锚点：`row containing filename "<target file>"`
- 操作锚点：`ellipsis button at the far right of that row`
- 删除锚点：`menu item with visible text 删除 in the row context menu`

**完成判定**

- 目标文件行从附件列表消失。
- 或进入删除确认弹窗并完成确认后，目标文件行消失。
- 若页面出现 `点击上传简历`、空附件态、或文件数量减少，也可视为删除成功信号。

## 5. AI 执行规范

### 5.1 必须遵循的定位优先级

1. 先定页面区域。
2. 再定标题/文案锚点。
3. 再定相对位置。
4. 最后才执行点击。

禁止直接按“页面里第一个同名按钮”点击。

### 5.2 每一步的推荐确认语义

#### Step A. 进入简历页

- 看到顶栏右上角 `简历`
- `简历` 左边是 `消息`
- `简历` 右边是用户头像

#### Step B. 锁定附件管理卡片

- 看到右侧卡片标题 `附件管理`
- 卡片标题右上角存在 `+`
- 卡片内部出现 `文件（x/3）`

#### Step C. 定位旧附件行

- 在 `附件管理` 卡片内部找到文件名
- 文件名示例：`resume.pdf`
- 该行最右端存在三点按钮

#### Step D. 删除旧附件

- 打开的是文件行上下文菜单
- 上下文菜单内部存在 `删除`
- 点击 `删除` 后文件行消失，或进入确认删除后文件行消失

#### Step E. 上传新附件

- 回到 `附件管理` 卡片头部
- 点击右上角 `+`
- 触发上传控件或文件选择

## 6. 面向实现的元素描述模板

下面这组描述比纯 CSS 选择器更稳，适合交给 AI 浏览器执行器：

### 6.1 P1 顶栏入口

```text
element_role: global_nav_entry
page: jobs/home
visible_text: 简历
container_hint: top global dark header
relative_position:
- right_of: 消息
- left_of: 用户头像
negative_anchors:
- 消息
- 头像
- 红点通知
- new 标签
action: click
expected_result: enter resume page
```

### 6.2 P2 附件管理上传入口

```text
element_role: attachment_upload_entry
page: resume
container_title: 附件管理
container_hint: right sidebar card
visible_icon: +
relative_position:
- top_right_of: 附件管理 card
negative_anchors:
- 导入已有简历
- 导出为附件简历
- 预览
action: click
expected_result: open upload control
```

### 6.3 P2 文件行三点菜单

```text
element_role: attachment_row_more_menu
page: resume
container_title: 附件管理
row_anchor_text: resume.pdf
relative_position:
- far_right_of: file row
negative_anchors:
- browser top-right menu
- other card menus
action: click
expected_result: open row context menu
```

### 6.4 P2 删除项

```text
element_role: attachment_delete_action
page: resume
parent_menu: row context menu opened from target attachment row
visible_text: 删除
negative_anchors:
- page-level delete buttons
- browser/system context menu
action: click
expected_result: target attachment disappears
```

## 7. 建议落到代码里的策略调整

现有 [BOSS_RESUME_SYNC_MAIN/index.ts](f:\Git\geekgeekrun\packages\ui\src\main\flow\BOSS_RESUME_SYNC_MAIN\index.ts) 里：

- `clickVisibleDeleteButton()` 主要按“页面上可见的删除文字”扫描，误选空间偏大。
- `clickImportEntry()` 主要按通用按钮文案扫描，没有先锁定 `附件管理` 卡片。

建议后续重构改成：

1. 先锁定 `附件管理` 卡片。
2. 再在卡片内定位目标文件行。
3. 再点击该行三点。
4. 再在该行菜单内点击 `删除`。
5. 上传动作只从 `附件管理` 卡片头部 `+` 进入。

这样能显著降低误点主体区“导入已有简历/导出为附件简历”的风险。

## 8. 验收标准

- AI 能稳定从职位页点击 `简历` 进入简历页。
- AI 能稳定识别右侧 `附件管理` 卡片，而不是中间主内容区。
- AI 能稳定在目标文件行右端打开三点菜单。
- AI 点击的是行级上下文菜单里的 `删除`，不是其他同名按钮。
- AI 删除后能回到 `附件管理` 卡片右上角 `+` 完成上传。
- 以上步骤都能用“区域 + 文案 + 相对位置 + 排除锚点”复述，不依赖脆弱的单一 DOM class。
