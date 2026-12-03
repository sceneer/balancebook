# 交接说明（给下一个 AI 开发者）

> 项目：**余额簿 BalanceBook** —— 基于 KernelSU-Style-UI-Kit 的离线记账 + 借款管理 Android App。
> 当前版本：**1.6.4 (versionCode 160)**。本文件描述现状、构建方式、关键设计、已知坑与建议下一步。

---

## 1. 项目在哪、怎么跑

- 源码根目录：仓库根（本文件所在目录）。
- 技术栈：Kotlin 2.4.20 / Jetpack Compose（BOM 2026.09.00）/ Miuix 0.9.4 / AGP 9.4.1 / Gradle 9.7.1。
- `compileSdk = 37`（Miuix 0.9.4 的 AAR 元数据强制要求），`targetSdk = 36`，`minSdk = 31`。
- 包名：`com.dsh.balancebook`（1.6.2 起由 `com.example.kernelsustyleuikit` 迁移），应用名：余额簿。
- 图标：由 `ledger-icons/icon-02-blue.svg` 转成的自适应图标（前景矢量 + 主题单色图标）。

### 环境（原开发机）

| 工具 | 路径 |
| --- | --- |
| JDK 21 | `C:\tools\jdk-21.0.12.1+1`（设置 `JAVA_HOME`） |
| Android SDK | `%LOCALAPPDATA%\Android\Sdk`（platform 37、build-tools 36.0.0） |
| Gradle | wrapper 9.7.1 |

构建前在仓库根创建 `local.properties`（模板见 `local.properties.example`，该文件已被 gitignore）：

```properties
sdk.dir=C\:\\Users\\Administrator\\AppData\\Local\\Android\\Sdk
```

### 常用命令

```powershell
$env:JAVA_HOME="C:\tools\jdk-21.0.12.1+1"

# 单测（86 个 JVM 测试）
.\gradlew.bat :app:testDebugUnitTest

# 真机/日常使用请构建 release（非 debuggable），debug 会明显卡顿
.\gradlew.bat :app:assembleRelease
# 产物：app/build/outputs/apk/release/KernelSUStyleUIKit_v1.5.5_155-release.apk
```

> **离线说明**：`gradle/wrapper/gradle-wrapper.properties` 提交的是官方 distributionUrl。
> 如果本机无法联网下载 Gradle，可执行 `scripts/use-local-gradle.ps1 -Zip ..\gradle-9.7.1-bin.zip`
> 把 wrapper 临时指到本地 zip（该改动不要提交）。原开发机上的 zip 在
> `C:\Users\Administrator\Documents\deepseek-harness\default-workspace\gradle-9.7.1-bin.zip`。

> **签名**：未配置 keystore 时 `apksign` 插件回退用 debug 签名；上架前需在
> `sign.example.properties` 基础上配置自己的 `KEYSTORE_FILE/KEYSTORE_PASSWORD/KEY_ALIAS/KEY_PASSWORD`。

---

## 2. 功能现状

四个主入口（`MainActivity` 的 HorizontalPager）：**首页 / 账单 / 借款 / 设置**。
二级页面：新增/编辑账单、新增/编辑借款、借款详情、Onboarding、模板主题页（ColorPalette）。

- 账单：支出/收入、分类、备注、日期；月度统计、分类汇总、按天分组；预算与超支。
- 借款：
  - 三种计息：按年利率 / 固定总利息 / 固定每期利息（后者只允许先息后本）。
  - 还款间隔按天（1–365，默认 30），到期日 = 起借日 + N×i 天；旧 v1 按月借款兼容 `MONTHS`。
  - 先息后本 / 等额本息，末期吸收分差。
  - **每笔借款独立开关「按分期提醒」**：关闭后不判逾期、不发通知，仅按总待收跟踪。
  - **自由还款**：详情页「记一笔还款」可输入任意金额/日期/备注；支持部分还款、跨多期、多还、提前还。
  - 还款记录可逐笔删除；支持撤销最后一笔、清空收款记录重算、删除借款。
  - 已收款后锁定本金/利息/期数/间隔/起借日/还款方式，只可改好友、备注、是否计入余额、提醒开关。
- 设置：借款提醒总开关、自动记账（微信/支付宝通知）、导入/导出 JSON、示例数据、清空记录、主题页。
- 额度与余额：初始余额和每月预算移到首页「总余额」卡片 / 「额度」按钮进入的独立页面，
  设置页不再直接显示这两项；权限类点击项已删除，开开关时自动申请或跳转授权。
- 提醒：`loan_reminders` 高优先级渠道，每天 9:00 AlarmManager 检查 3 天内到期/逾期；
  BootReceiver 重排；同一借款同期一天最多一次；点击打开借款页。
- 完全离线：APK 无 `INTERNET` 权限（依赖库自带权限用 `tools:node="remove"` 移除）。
- 借款主开关（1.6.1）：新建/编辑借款时「计算利息」「分期提醒」为独立主开关；
  关闭利息 = 无息借款（本金均摊），关闭分期提醒 = 隐藏还款间隔/期数/还款方式/还款计划，
  详情与列表只保留本金、待收、进度等金额信息（JSON 新增 `loans[].interestEnabled`，默认 true）。
- 通知自动记账（1.6.0，实验性）：设置页开启后跳系统「通知使用权」授权，
  监听微信 / 支付宝支付通知，解析金额与方向后自动生成账单（带来源标签）。
  纯本地解析、不联网；解析规则见 `finance/PayNotificationParser.kt`，有 27 个 JVM 单测。

---

## 3. 关键代码结构与设计

```
app/src/main/java/com/example/kernelsustyleuikit/
├── finance/                       # 纯 Kotlin 领域层，无 Android 依赖，可 JVM 单测
│   ├── Models.kt                  # Transaction / Loan / LoanPayment / AppSettings / FinanceState
│   ├── LoanCalculator.kt          # 还款计划、覆盖期数、下一期剩余、状态、校验 + FinanceCalculator
│   ├── Money.kt                   # 元↔分、格式化、日期
│   ├── PayNotificationParser.kt   # 微信/支付宝支付通知解析（纯 Kotlin）
│   └── BalanceBookCodec.kt        # version 1/2 JSON 编解码与迁移
├── data/BalanceBookRepository.kt  # 单例 StateFlow 仓库，原子写入 / 导入导出 / 示例数据
├── notify/                        # 通知使用权服务、授权检测、自动记账入库
├── reminder/                      # AlarmManager、通知渠道、Boot 重排
└── ui/
    ├── MainActivity.kt            # 四页 Pager + miuix NavDisplay + 主题/开关接线
    ├── navigation3/Routes.kt      # Main / AddTransaction / AddLoan / LoanDetail / ColorPalette
    └── screen/finance/            # 首页、账单、借款列表、设置、账单编辑、借款编辑、详情、Onboarding
```

### 借款计算（必须保持一致）

- 金额全部 `Long` 分；输入用 `BigDecimal` 转分。
- 周期利率：`DAYS: 年利率/100/365×N`；`MONTHS: 年利率/100/12`。
- 先息后本：每期利息，末期本金+利息；固定总利息均摊、末期吸收余数。
- 等额本息：`pmt = round(P·r·(1+r)^n / ((1+r)^n−1))`，末期用剩余本金抹平；
  固定总利息 + 等额本息 = 把「本金+总利息」均分。
- 自由还款后的进度（`LoanCalculator`）：
  - `paidCents = Σ payments.amount`。
  - `paidCount`（覆盖期数）= 累计已还 ≥ 累计应还的期数；旧数据显式 `period` 也计入，取较大值。
  - `nextInstallment` = 第一个未覆盖期；`nextRemainingCents` = 该期累计应还 − 已还（0..该期金额）。
  - `settled` = 覆盖全部期数或 `outstanding <= 0`（允许还多）。
  - 关闭 `reminderEnabled` 时状态固定为 NORMAL（不判逾期）。
- 余额 = 初始余额 + 收入 − 支出 − 计入余额且起借日 ≤ 今天的本金 + 已收还款。

### JSON（`filesDir/balance_book.json`）

- 导出 `version: 2`；导入兼容 v1/v2，缺字段有默认值；损坏文件导入失败且不改原数据。
- 借款新增字段（向后兼容，仍是 v2）：
  - `loans[].reminderEnabled`（默认 true）
  - `payments[].id`、`payments[].note`
  - `payments[].period = 0` 表示自由还款；旧数据为 1-based 期数。
- 写入：临时文件 → fsync → `.bak` → rename；读取失败重命名 `.corrupt-<ts>`。

### UI 关键点（容易改坏的）

1. **根导航必须包在 Miuix `Scaffold` 里**：
   `BalanceBookApp` 用 `top.yukonga.miuix.kmp.basic.Scaffold { NavDisplay(...) }`，
   它提供 `popupHost`。去掉后主题页「强调色」「页面切换手势」等下拉菜单只出现遮罩、不显示内容。
2. **悬浮底栏 / 液态玻璃**：`MainScreen` 在「悬浮底栏 + 液态玻璃」开启时给 pager 挂
   `Modifier.layerBackdrop(backdrop)`；否则玻璃采样空纹理会变黑。
   常规 NavigationBar 的模糊层只在 `!enableFloatingBottomBar` 时挂，避免两层全屏纹理掉帧。
3. 主题页开关（`enable_blur` / `enable_floating_bottom_bar` / `enable_floating_bottom_bar_blur`）
   由 `rememberUiPrefs()` 监听 SharedPreferences 后提供给 CompositionLocal；不要写死。
4. 页面骨架统一 `FinancePage(title, onBack, actions, extraBottomPadding)`，内容用 `LazyListScope`。

---

## 4. 测试

- JVM 单测 115 个：`app/src/test/java/com/example/kernelsustyleuikit/`
  - `PayNotificationParserTest`（27 个）：微信/支付宝支付、收款、转账、退款、千分位金额、
    营销/待支付/聊天/失败通知忽略、分类映射、去重键与稳定交易 id、bigText/textLines。
  - `LoanCalculatorTest`：8.1–8.2 全部验收数字、legacy MONTHS、零利率、末期限差、非法组合、边界。
  - `LoanProgressTest`：进度/撤销、状态流转、部分还款、多还结清、关闭提醒不判逾期、末期含本金。
  - `BalanceBookCodecTest`：v1 迁移、v2 往返、导出→清空→导入、损坏 JSON、缺字段、自由还款多笔。
  - `FinanceCalculatorTest`：预算/超支/跨月、未来借款不扣余额、还款回补、汇总。
  - `MoneyTest`。
- 实机（OnePlus 25053RT47C，Android 16，1280×2772@120Hz）已验证：
  主题菜单、悬浮底栏/玻璃开关、通知、v1 导入、导出、自由还款/部分还款/关闭提醒。
  release 构建 90th 帧耗时约 9ms，debug 约 22ms —— **真机不要用 debug**。

---

## 5. 已知限制 / 建议下一步

0. **自动记账是启发式解析（1.6.0 新增，实验性）**：
   - 需要用户手动在系统设置里授予「通知使用权」；App 内不能弹窗申请。
   - 微信 / 支付宝不同版本的通知文案可能变化；当前规则覆盖
     「微信支付 / 微信收款助手 / [转账] 已收款 / 支付宝成功付款 / 收款到账 / 退款到账」等常见格式。
     识别不到时可先看「设置 → 自动记账」卡片以及 `adb logcat -s PayNotificationListener`。
   - 去重窗口为「来源 + 方向 + 金额 + 3 分钟」，3 分钟内两笔同金额支付可能只记一笔。
   - 群通知摘要、常驻通知、被系统折叠的通知会被跳过；关闭通知权限会导致漏记。
   - debug 构建可用 `adb shell cmd notification post -t "微信支付" -S bigtext "向 星巴克 付款成功 ¥32.00" test`
     自测全链路（release 构建该分支不生效）。
1. **R8 未开启**（`app/build.gradle.kts` 中 release `isMinifyEnabled = false`）。
   若要开启，请先补 `kotlinx.serialization` / `miuix-nav` / Compose 的 keep 规则并回归测试。
2. 主题页的「界面缩放」（`page_scale`）当前只写 pref，`MainActivity` 没有像原模板那样
   用 `LocalDensity` 应用缩放；需要的话参考模板旧 `MainActivity` 的 `Density(...)` 逻辑补上。
3. 模板自带的 Home/Settings/About/Permission 示例页仍保留在源码但未挂到导航，可在确认无用后删除。
4. `FinanceState.settings` 里的 `blur/floatingNav/liquidGlass/navBadges` 是旧数据兼容字段，
   实际外观开关走 SharedPreferences；如需统一需重构。
5. 通知的「每天 9:00」使用 `setInexactRepeating`，Doze 下可能延后；未申请精确闹钟权限。
6. 现有 UI 没有 Compose UI 测试；只有 JVM 单测与手工真机验证。
7. 备份使用 `allowBackup=true`；如需更强隐私可评估关闭系统备份。

---

## 6. 交付物

- 本仓库（含 git 历史，tag `v1.5.5`）。
- 源码压缩包：`余额簿-源码-1.5.5.zip`（`git archive` 导出，不含 `.git`、`build/`、`local.properties`）。
- 可安装 APK：`余额簿-1.6.4.apk`（release，debug 签名）。
- 详细需求文档：仓库内 `README.md`；本文件 `HANDOFF.md`。

接手时建议顺序：`README.md` → `HANDOFF.md` → `finance/LoanCalculator.kt` 与 `BalanceBookCodec.kt`
→ `ui/screen/finance/LoanDetailPage.kt` → 跑 `testDebugUnitTest` → 构建 release 装机。

---

## 7. 网页版（docs/，2026-12 新增）

同一套功能做成纯静态网页，无框架、无后端、无构建步骤，数据存浏览器 localStorage。

- 在线访问（GitHub Pages，源 = `main` 分支 `/docs`，HTTPS）：<https://sceneer.github.io/balancebook/>
- 本地访问：桌面 `启动余额簿网页版.bat`（或 `cd docs && python -m http.server 8090`），
  Edge/Chrome 打开 <http://127.0.0.1:8090/>；同一 Wi-Fi 的 Mac / iPhone Safari 打开
  `http://<电脑局域网IP>:8090/`（开发机示例 192.168.31.182）。
- 入口文件：`docs/index.html`、`docs/styles.css`、`docs/app.js`（约 2.4k 行）。
- 数据键：localStorage `balancebook.web.v2`；导出 JSON 与安卓版 version 2 兼容
  （`settings` / `transactions` / `loans` 字段一致，含 `interestEnabled`、`reminderEnabled`、
  `interestMode`、`fixedInterestScope`、`payments` 等），可双向导入导出。
- 已实现：首页概览（总余额 / 本月结余 / 借出待收 / 预算进度 / 最近流水）、账单
  （月份切换、收支统计、分类占比、按天分组、增删改）、借款（汇总、筛选、详情、
  利息与分期提醒主开关、还款计划、还款记录、删除）、额度与余额、设置
  （主题、提醒开关、导入导出、示例数据、清空）。支持 `?demo=1` 演示数据、
  `?selftest=1` 自检（17 项：等额本息/先息后本/无息/固定利息/还款进度/日期/JSON 往返）。
- 已验证：Edge 无头渲染截图正常；自检 17/17 PASS；Pages 构建 `built`，
  线上 `index.html`、`app.js`、`styles.css` 均 HTTP 200。
- 限制：网页版无法读取系统通知，通知自动记账仅安卓版；无云同步（数据只在本机浏览器）；
  不同浏览器的 localStorage 相互隔离，换浏览器/换电脑请用导出/导入 JSON 迁移。
  借款计算与安卓版同一套规则（按 365 天/12 月折算、先息后本/等额本息、固定利息总/每期）。
