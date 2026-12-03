# 观潮 · 市场研究台

面向个人投资者的 A 股收盘与分时研究网站。界面、收盘快照与模型结果由 GitHub Pages 提供静态文件。用户配置保存在当前浏览器。

> 本站仅用于个人学习、研究和记录，不构成任何投资建议。行情数据可能存在延迟或错误，请以交易所和券商官方数据为准。回测结果不代表未来收益。

## 架构与目录

```text
GitHub Actions（定时或手动）
    └─ Python + AKShare → 行情标准化 → 指标、筛选快照、回测 → public/data/
                                                                │
                                                  Vite build → dist/ → GitHub Pages
                                                                │
                                                React 页面 + 浏览器本地配置
```

```text
src/
  charts/                 K 线、时间聚合、净值走势图
  components/             搜索、报价表、加载与错误状态
  data/                   TypeScript 数据契约、快照读取与缓存
  indicators/             可配置图表指标与说明
  pages/                  总览、自选、详情、指标库、选股、回测、复盘、组合、设置
  stores/                 localStorage、导出与导入所需的读写
  utils/                  价格单位和组合风险计算
public/
  data/
    market-overview.json  总览、证券目录及筛选字段
    stocks/<代码>.json     日 K、指标、信号、估值、资讯和预计算回测
    status.json           快照状态与最近真实更新尝试（由数据脚本维护）
scripts/
  akshare_source.py        免费数据源、请求隔离和数据清洗
  research.py              指标、技术信号、策略计算
  build_static_data.py     演示或真实快照生成
  test_research.py         数据和回测回归验证
.github/workflows/
  update-data.yml          生成、提交及推送数据
  deploy-pages.yml         构建、上传和部署站点
```

## 本地运行

需要 Node.js 22.12+（或 20.19+）。重算演示数据需要 Python 3.9+，真实行情依赖建议使用 Python 3.12。

```bash
npm install
npm run dev
npm run build
```

用终端打印的本地 URL 打开。默认数据包覆盖 12 只示例 A 股和上证指数、深证成指、沪深 300。演示价格、估值、信号和净值是合成样本，页面全局显示演示提示。重建同一份演示样本可运行：

```bash
python3 scripts/build_static_data.py --mode demo
```

## 从 Fork 到 GitHub Pages

1. Fork 承载这份源码的仓库。持有源码文件夹时，也可新建 GitHub 仓库，将 **文件夹内** 的文件推送至默认分支。工作流位于隐藏目录 `.github/`。
2. 打开仓库 **Settings → Pages → Build and deployment**，将 **Source** 设为 **GitHub Actions**。在 **Actions** 标签页启用此 Fork 的工作流。
3. 打开 **Actions → Deploy GitHub Pages → Run workflow**，选择默认分支。部署成功后在运行详情或 **Settings → Pages** 中打开发布 URL。
4. 打开 **Actions → Update market data → Run workflow**，选择默认分支。工作流需要默认分支允许本仓库的 `GITHUB_TOKEN` 写入数据提交。组织策略、仓库规则或分支保护限制直接推送时，按仓库的写入策略配置机器人权限。
5. 检查更新步骤和 GitHub Pages 部署。上线后在「数据与设置」核对交易日、来源、生成时间和缺失字段。首次更新前，页面显示自带演示快照。

定时任务周一至周五北京时间 17:30 触发，对应 UTC 09:30。GitHub 的定时任务可能延迟。周末、休市和上游延迟以接口的有效交易日为准。数据成功提交后，同一工作流调用 Pages 部署流程，使用提交后的默认分支；更新失败时，发布保留下来的行情和失败记录。

构建优先使用 `actions/configure-pages` 返回的 `base_path`。普通仓库为 `/<仓库名>/`，用户站点或自定义站点根路径为 `/`。本地可明确模拟：

```bash
PAGES_BASE=/market-desk/ npm run build
PAGES_BASE=/market-desk/ npm run preview
```

将 `<仓库名>` 换成自己的仓库名。页面使用 Hash 路由，证券详情支持形如 `/<仓库名>/#/stock/600519` 的直达链接。行情 JSON、图标和编译资产使用同一部署前缀。

## 手动更新数据

```bash
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r scripts/requirements.txt
python scripts/build_static_data.py --mode live
```

在独立目录验证一只股票和三项指数，避免改动工作区的发布数据：

```bash
python scripts/build_static_data.py --mode live --codes 600519 --output /tmp/market-desk-data
python -m unittest discover -s scripts -p 'test_*.py'
```

收盘统计由行情源脚本生成，浏览器从本站读取 JSON。首页通过 CORS 读取腾讯证券的分钟曲线与随附的指数报价，覆盖上证指数、深证成指和沪深 300。脚本对免费数据源设置限时、重试和备用端点。关键行情失败时保留最近有效文件，页面显示失败记录；部分辅助字段不可得时保留可用行情，缺失字段显示破折号。读取静态文件失败时，浏览器可回退到先前有效的总览与最近打开的证券历史；无缓存时显示重试入口。浏览器禁用或清理存储时，缓存与个人配置随之失效。

默认选股池是随脚本配置的一组股票。要调整实盘覆盖范围，可修改 `scripts/build_static_data.py` 中的默认证券清单，或配置 `--codes`。自选与组合输入只使用静态快照已收录的证券。港股、美股和 ETF 可以扩展数据源以及代码约定，当前行情管线面向 A 股。

## 常用口径

- **首页分时** 交易时段内，页面可见时约每 15 秒拉取三大指数报价。指数卡片显示北京时间的实际报价时间，曲线单独标注最后一个分钟数据点。缺少当日报价时，卡片优先使用当日分时，收盘快照回退会注明交易日。分时接口不可用时可切回历史日线。
- **市场成交额与主力资金流** 均对应收盘快照所示交易日。沪深 A 股成交额优先使用上交所及深交所日度统计，资金流优先使用东方财富的历史净额。具体来源见「数据与设置」。
- **K 线**：前复权与不复权历史分别保存。周、月线按日线聚合，最后一根可能为未结束周期。金额以元记，成交量按股记，涨跌幅、换手率和收益以小数存储，量比是倍数。
- **指标**：包含均线、MACD、DMI/ADX、一目均衡表、RSI、KDJ、CCI、WR、ROC、动量、布林带、ATR、标准差通道、OBV、均量、量比、换手率、BIAS、PSY、VR、MFI。换手率依赖供应商数据，筹码分布需要更细粒度持仓或成交明细。缺失时显示原因。切换周期或修改参数时按图表选择重新计算指标。
- **筛选与技术评分**：筛选使用生成时的默认参数和快照覆盖范围。多个条件同时应用时取交集。分数使用均线距离和收益动量的静态阈值，信号来自指定指标条件。20 日年化波动率供筛选使用。估值、财报增长、股息率、资金流和新闻字段取决于来源覆盖与接口状态，个股资讯展示数据源返回的新闻链接，演示数据单独标注。
- **回测**：双均线、MACD、RSI、布林带回归与突破策略都先在收盘计算信号，再用下一交易日开盘价模拟执行。模拟仅做多，考虑每边 0.03% 佣金及 0.05% 滑点，允许小数股，交易次数与胜率统计已平仓交易。未实现历史涨跌停、停牌成交队列、手续费最低额与复杂税费。年化使用 252 个交易日，夏普计算的无风险利率为 0。
- **组合**：根据当前输入的成本、数量和快照报价估算市值与盈亏。用统一交易日上的历史收益回放当前固定权重，提供年化波动、最大回撤、HHI、基准比较与边际风险贡献。这个口径描述一套固定权重的历史模拟。
- **涨跌颜色**：沿用 A 股红涨绿跌。指数、估值、报告、组合和回测都以各自页面标注的交易日或期间为准。

站点图表使用 [TradingView Lightweight Charts™](https://www.tradingview.com/)。

## 验收清单

- [ ] 用 `npm install && npm run build` 生成 `dist/`。
- [ ] 用配置了相同 `PAGES_BASE` 的本地预览验证仓库子路径，检查脚本、图标和 JSON 均成功加载。
- [ ] 打开总览、自选、证券详情、指标库、筛选、回测、复盘、组合和设置。
- [ ] 检查日周月、复权、成交量/额；切换至少 10 个指标，修改参数后刷新验证本地保存。
- [ ] 新增、移除自选，保存筛选模板，新增交易日志和持仓，导出并重新导入配置。
- [ ] 在已加载过数据的浏览器阻断快照请求，确认仍能看到最后可用的行情和降级提示。用无缓存的会话验证错误与重试入口。
- [ ] 在 GitHub 手动触发数据工作流，确认更新日志与生成的 JSON。核对实际 Pages 地址和该工作流的部署结果。
