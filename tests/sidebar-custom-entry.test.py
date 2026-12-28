"""Sidebar custom-design entry — 平级入口：RoCE · Spectrum-X / InfiniBand · Quantum-3 / 自定义设计.

页面逻辑决策（2026-11-24）：自定义设计放进左侧“网络技术”分组，与两套 NVIDIA RD 并列，
用于 NV RD 方案之外的补充能力。本用例覆盖：
1) 三选项并列与 RD 参数分组随模式收起/恢复；
2) 未提交前不冒充自定义 BOM（结果仍为 RD，同时给出过渡提示）；
3) 在画布保存后侧边栏保持“自定义设计”选中，来源徽标/版本胶囊切换；
4) BOM 范围开关在自定义模式下作用于拓扑图纸并即时重建 BOM；
5) 一键回到 RoCE；再次进入时可恢复已保存的自定义设计。
"""
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
BASE = 'http://127.0.0.1:8765'
passed = []


def check(condition, message):
    assert condition, message
    passed.append(message)
    print('PASS', message, flush=True)


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width': 1600, 'height': 1200})
    errors = []
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.goto(BASE, wait_until='networkidle')
    page.wait_for_function('() => window.BOMStudio && BOMStudio.getResult().valid', timeout=15000)

    values = page.eval_on_selector_all('#networkType button', 'els => els.map((e) => e.dataset.value)')
    check(values == ['roce', 'ib', 'custom'], '侧边栏网络技术提供 roce/ib/custom 三个并列选项')
    check(page.is_visible('#scaleGroup') and page.is_visible('#serverGroup') and page.is_visible('#shuffleGroup'),
          'RD 模式下规模/服务器/Shuffle 分组可见')

    page.click('#networkType [data-value="custom"]')
    check(page.is_hidden('#scaleGroup'), '进入自定义后“集群规模”收起')
    check(page.is_hidden('#serverGroup'), '进入自定义后“服务器接入”收起')
    check(page.is_hidden('#shuffleGroup'), '进入自定义后“Shuffle 方案”收起')
    check(page.is_hidden('#planeModeField'), '进入自定义后“平面模式”收起')
    check(page.is_hidden('#tierModeField') and page.is_hidden('#switchModelField'), '进入自定义后“层级/交换机”收起')
    check(page.is_visible('#customModeNote'), '自定义模式说明与画布入口可见')
    check('用户自定义拓扑' in page.locator('.source-chip').inner_text(), '来源徽标切换为用户自定义拓扑')
    check(page.locator('.version-pill').inner_text() == 'CUSTOM · USER-DEFINED', '版本胶囊切换为 CUSTOM · USER-DEFINED')
    check(not page.is_hidden('#tab-studio'), '选择自定义设计后自动进入物理拓扑画布')
    check(page.evaluate('() => window.PhysicalTopology._state.graph.mode') == 'custom', '画布进入用户自定义图模式')
    check(page.locator('#ptCustomEmpty, #physicalTopology [data-action="custom-empty"], #physicalTopology [data-action="ra"]').count() == 0,
          '画布工具栏不再提供“自定义设计 / 返回 RA”重复入口')
    check(page.evaluate('() => BOMStudio.getResult().networkType') == 'roce', '保存前结果口径不冒充自定义 BOM')
    check('自定义设计模式' in (page.locator('#noticeWrap').inner_text() or ''), '主区域给出“保存后更新 BOM”的过渡提示')
    check(page.is_disabled('#includeSoftware'), '自定义模式停用“软件 / 服务”（自定义图无软件行）')

    # 空白自定义草稿直接切回 RD：不得保留自定义画布，也不得停在物理拓扑页。
    page.click('#networkType [data-value="roce"]')
    page.wait_for_function('() => BOMStudio.getResult().networkType === "roce"', timeout=15000)
    blank_exit = page.evaluate('({mode:PhysicalTopology._state.graph?.mode,profile:PhysicalTopology._state.graph?.profile,tab:document.querySelector(".tab.active")?.dataset.tab})')
    check(blank_exit['mode'] != 'custom' and blank_exit['profile'] == 'roce' and blank_exit['tab'] == 'bom' and page.is_hidden('#tab-studio'),
          '空白自定义切回 RoCE 后恢复 RD 图纸并显示 BOM，而非旧画布')
    page.click('#networkType [data-value="custom"]')
    page.wait_for_function('() => window.PhysicalTopology._state.graph?.mode === "custom"', timeout=15000)

    page.locator('#ptTopologyImport').set_input_files(str(ROOT / 'assets/custom-topology-example.json'))
    page.locator('#physicalTopology [data-action="save"]').click()
    page.wait_for_function('() => BOMStudio.getResult().networkType === "custom"', timeout=15000)
    check('active' in (page.get_attribute('#networkType [data-value="custom"]', 'class') or ''),
          '保存自定义 BOM 后侧边栏保持“自定义设计”选中')
    optics_before = page.evaluate('() => BOMStudio.getResult().stats.totalOptics')
    check(optics_before > 0, '导入示例自定义拓扑的光模块进入 BOM')

    page.locator('label:has(#includeOptics)').click()
    page.wait_for_function('() => BOMStudio.getResult().stats.totalOptics === 0', timeout=15000)
    check(True, '关闭“光模块”后自定义 BOM 立即剔除光模块行')
    page.locator('label:has(#includeOptics)').click()
    page.wait_for_function(f'() => BOMStudio.getResult().stats.totalOptics === {optics_before}', timeout=15000)
    check(True, '重新开启“光模块”后数量恢复')

    page.click('#networkType [data-value="roce"]')
    page.wait_for_function('() => BOMStudio.getResult().networkType === "roce"', timeout=15000)
    saved_exit = page.evaluate('({mode:PhysicalTopology._state.graph?.mode,profile:PhysicalTopology._state.graph?.profile,tab:document.querySelector(".tab.active")?.dataset.tab})')
    check(saved_exit['mode'] != 'custom' and saved_exit['profile'] == 'roce' and saved_exit['tab'] == 'bom' and page.is_hidden('#tab-studio'),
          '已保存自定义切回 RoCE 后同样恢复 RD 图纸并返回 BOM')
    check(page.is_visible('#scaleGroup') and page.is_visible('#serverGroup') and page.is_visible('#shuffleGroup'),
          '回到 RD 后输入分组全部恢复')
    check(page.is_visible('#planeModeField') and page.is_visible('#tierModeField') and page.is_visible('#switchModelField'),
          '回到 RD 后平面/层级/交换机字段恢复')
    check('Spectrum-X' in page.locator('.source-chip').inner_text(), '来源徽标回到 Spectrum-X RD')
    check(not page.is_disabled('#includeSoftware'), '软件/服务开关恢复可用')
    check(page.is_hidden('#customModeNote'), '自定义模式说明收起')

    # 已提交的自定义设计：再次从侧边栏进入可直接恢复。
    page.on('dialog', lambda dialog: dialog.accept())
    page.click('#networkType [data-value="custom"]')
    page.wait_for_function('() => BOMStudio.getResult().networkType === "custom"', timeout=15000)
    check(page.evaluate('() => BOMStudio.getResult().topology.graph.nodes.length') > 0,
          '侧边栏再次进入可恢复已保存的自定义设计')
    check('用户自定义拓扑' in page.locator('.source-chip').inner_text(), '恢复后来源徽标再次为用户自定义拓扑')

    check(not errors, f'无页面运行时错误: {errors}')
    browser.close()

print(f'\n{len(passed)} checks passed')
