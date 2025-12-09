const LS_KEY = "liquid_finance_state_v1"

const DEFAULT_STATE = {
  baseSalary: 125,
  vndRate: 25000,

  balanceUsd: 0,
  balanceSeeded: false,
  lastSalaryUsd: null,

  weeklyDepositedUsd: 0,
  teamBonus: false,
  lastWeeklyResetKey: null,

  deposits: [],
  goals: [],

  tiers: [
    { id: "t1", min: 0, max: 2600, rate: 2.0 },
    { id: "t2", min: 2600, max: 2900, rate: 3.0 },
    { id: "t3", min: 2900, max: 3200, rate: 3.5 },
    { id: "t4", min: 3200, max: 3200, rate: 4.0 }
  ],

  weeklySummaries: [],

  monthOverrides: {}
}

let state = loadState()
migrateState()

const els = {
  salaryUsd: document.getElementById("salaryUsd"),
  salaryVnd: document.getElementById("salaryVnd"),
  balanceUsd: document.getElementById("balanceUsd"),
  balanceVnd: document.getElementById("balanceVnd"),
  topProgressFill: document.getElementById("topProgressFill"),
  topProgressMeta: document.getElementById("topProgressMeta"),
  currentTierRate: document.getElementById("currentTierRate"),
  currentTierLabel: document.getElementById("currentTierLabel"),
  tierHint: document.getElementById("tierHint"),
  teamBonusToggle: document.getElementById("teamBonusToggle"),
  weeklyDepositedLabel: document.getElementById("weeklyDepositedLabel"),
  baseSalaryLabel: document.getElementById("baseSalaryLabel"),
  activeRate: document.getElementById("activeRate"),
  tiersGrid: document.getElementById("tiersGrid"),
  monthsRow: document.getElementById("monthsRow"),
  goalsList: document.getElementById("goalsList"),
  goalsOverallFill: document.getElementById("goalsOverallFill"),

  btnOpenDeposit: document.getElementById("btnOpenDeposit"),
  btnEditBalance: document.getElementById("btnEditBalance"),
  btnEditSalary: document.getElementById("btnEditSalary"),
  btnPlus: document.getElementById("btnPlus"),
  btnMinus: document.getElementById("btnMinus"),
  btnAddGoal: document.getElementById("btnAddGoal"),

  toast: document.getElementById("toast"),

  modalBackdrop: document.getElementById("modalBackdrop"),
  modalTitle: document.getElementById("modalTitle"),
  modalBody: document.getElementById("modalBody"),
  modalOk: document.getElementById("modalOk"),
  modalCancel: document.getElementById("modalCancel"),
  modalClose: document.getElementById("modalClose")
}

let modalResolve = null
let modalReject = null

boot()

function boot(){
  wireUI()
  weeklyResetCheck()
  renderAll()
  setInterval(weeklyResetCheck, 25_000)
}

function wireUI(){
  els.teamBonusToggle.checked = !!state.teamBonus
  els.teamBonusToggle.addEventListener("change", () => {
    state.teamBonus = els.teamBonusToggle.checked
    saveState()
    renderAll()
    toast("Командный бонус обновлен")
  })

  els.btnOpenDeposit.addEventListener("click", openDepositModal)
  els.btnEditBalance.addEventListener("click", openBalanceModal)
  els.btnEditSalary.addEventListener("click", openBaseSalaryModal)

  els.btnPlus.addEventListener("click", () => openQuickAdjustModal(+1))
  els.btnMinus.addEventListener("click", () => openQuickAdjustModal(-1))

  els.btnAddGoal.addEventListener("click", openAddGoalModal)

  els.modalCancel.addEventListener("click", () => closeModal(false))
  els.modalClose.addEventListener("click", () => closeModal(false))
  els.modalBackdrop.addEventListener("click", (e) => {
    if(e.target === els.modalBackdrop) closeModal(false)
  })

  document.addEventListener("keydown", (e) => {
    if(e.key === "Escape" && els.modalBackdrop.classList.contains("open")) closeModal(false)
  })
}

/* ---------- Migration ---------- */

function migrateState(){
  if(!Array.isArray(state.deposits)) state.deposits = []
  if(!Array.isArray(state.goals)) state.goals = []
  if(!Array.isArray(state.tiers)) state.tiers = structuredClone(DEFAULT_STATE.tiers)
  if(!Array.isArray(state.weeklySummaries)) state.weeklySummaries = []

  if(typeof state.balanceSeeded !== "boolean") state.balanceSeeded = false
  if(state.lastSalaryUsd !== null && !Number.isFinite(num(state.lastSalaryUsd))) state.lastSalaryUsd = null

  if(typeof state.monthOverrides !== "object" || state.monthOverrides === null || Array.isArray(state.monthOverrides)){
    state.monthOverrides = {}
  }

  state.weeklySummaries = state.weeklySummaries
    .filter(s => s && typeof s === "object" && s.weekKey)
    .map(s => {
      const team = !!s.teamBonus
      const depositedUsd = round2(num(s.depositedUsd))
      const baseSalary = Number.isFinite(num(s.baseSalary)) ? round2(num(s.baseSalary)) : round2(num(state.baseSalary))
      const tierRate = Number.isFinite(num(s.tierRate))
        ? num(s.tierRate)
        : Math.max(0, num(s.rate) - (team ? 1 : 0))

      const rate = Number.isFinite(num(s.rate)) ? num(s.rate) : (tierRate + (team ? 1 : 0))
      const salaryUsd = round2(baseSalary + depositedUsd * (rate / 100))

      const finalized = typeof s.finalized === "boolean" ? s.finalized : true

      return {
        ...s,
        depositedUsd,
        baseSalary,
        tierRate,
        teamBonus: team,
        rate,
        salaryUsd,
        finalized
      }
    })

  for(const k of Object.keys(state.monthOverrides)){
    const v = state.monthOverrides[k]
    if(!v || typeof v !== "object"){
      delete state.monthOverrides[k]
      continue
    }
    const count = v.count === null || v.count === undefined || v.count === "" ? null : Math.trunc(clampInt(v.count, 0, 999999999))
    const totalUsd = v.totalUsd === null || v.totalUsd === undefined || v.totalUsd === "" ? null : round2(clamp(num(v.totalUsd), 0, 999999999))
    const salaryUsd = v.salaryUsd === null || v.salaryUsd === undefined || v.salaryUsd === "" ? null : round2(clamp(num(v.salaryUsd), 0, 999999999))
    const hasAny = (count !== null) || (totalUsd !== null) || (salaryUsd !== null)
    if(!hasAny){
      delete state.monthOverrides[k]
    }else{
      state.monthOverrides[k] = { count, totalUsd, salaryUsd }
    }
  }

  saveState()
}

/* ---------- Weekly reset MSK ---------- */

function weeklyResetCheck(){
  const weekKey = getWeekStartKeyMSK()

  if(!state.lastWeeklyResetKey){
    state.lastWeeklyResetKey = weekKey
    saveState()
    return
  }

  if(state.lastWeeklyResetKey !== weekKey){
    finalizePreviousWeekSummary(state.lastWeeklyResetKey)

    state.lastWeeklyResetKey = weekKey

    state.lastSalaryUsd = null

    saveState()
    renderAll()
    toast("Новая неделя")
  }
}

function finalizePreviousWeekSummary(prevKey){
  if(!prevKey) return

  const depositedPrev = round2(getDepositsSumForWeek(prevKey))

  const tierInfoNoBonus = getActiveRateInfo(depositedPrev, state.tiers, false)
  const tierRate = num(tierInfoNoBonus.tierRate)

  const teamBonus = !!state.teamBonus
  const totalRate = tierRate + (teamBonus ? 1 : 0)

  const baseSalarySnapshot = round2(num(state.baseSalary))
  const salary = round2(baseSalarySnapshot + depositedPrev * (totalRate / 100))

  const summary = state.weeklySummaries.find(s => s.weekKey === prevKey)
  if(summary){
    summary.depositedUsd = depositedPrev
    summary.baseSalary = baseSalarySnapshot
    summary.tierRate = tierRate
    summary.teamBonus = teamBonus
    summary.rate = totalRate
    summary.salaryUsd = salary
    summary.finalized = true
  }else{
    state.weeklySummaries.push({
      weekKey: prevKey,
      depositedUsd: depositedPrev,
      baseSalary: baseSalarySnapshot,
      tierRate: tierRate,
      teamBonus: teamBonus,
      rate: totalRate,
      salaryUsd: salary,
      finalized: true
    })
  }
}

/* ---------- Render ---------- */

function renderAll(){
  normalizeTiers()

  const currentWeekKey = state.lastWeeklyResetKey || getWeekStartKeyMSK()
  state.weeklyDepositedUsd = round2(getDepositsSumForWeek(currentWeekKey))

  const rateInfo = getActiveRateInfo(state.weeklyDepositedUsd, state.tiers, state.teamBonus)
  const salaryUsd = calcSalaryUsd(state.baseSalary, state.weeklyDepositedUsd, rateInfo.rate)

  syncBalanceWithSalary(salaryUsd)

  els.salaryUsd.textContent = fmtUsd(salaryUsd)
  els.salaryVnd.textContent = fmtVnd(salaryUsd * state.vndRate)

  els.balanceUsd.textContent = fmtUsd(state.balanceUsd)
  els.balanceVnd.textContent = fmtVnd(state.balanceUsd * state.vndRate)

  els.weeklyDepositedLabel.textContent = fmtUsd(state.weeklyDepositedUsd, 0)
  els.baseSalaryLabel.textContent = fmtUsd(state.baseSalary)
  els.activeRate.textContent = `${trimRate(rateInfo.rate)}%`

  els.currentTierRate.textContent = `${trimRate(rateInfo.tierRate)}%`
  els.currentTierLabel.textContent = rateInfo.tierLabel
  els.tierHint.textContent = rateInfo.hint

  renderTopProgress()
  renderTiers(rateInfo)
  renderMonths()
  renderGoals()
}

function syncBalanceWithSalary(currentSalaryUsd){
  const s = round2(num(currentSalaryUsd))

  if(!state.balanceSeeded){
    if(!Number.isFinite(num(state.balanceUsd)) || num(state.balanceUsd) === 0){
      state.balanceUsd = s
    }
    state.balanceSeeded = true
    state.lastSalaryUsd = s
    saveState()
    return
  }

  if(state.lastSalaryUsd === null || state.lastSalaryUsd === undefined || !Number.isFinite(num(state.lastSalaryUsd))){
    state.lastSalaryUsd = s
    saveState()
    return
  }

  const last = round2(num(state.lastSalaryUsd))
  const delta = round2(s - last)

  if(delta !== 0){
    state.balanceUsd = round2(Math.max(0, num(state.balanceUsd) + delta))
    state.lastSalaryUsd = s
    saveState()
  }
}

function renderTopProgress(){
  const target = getPlanTargetUsd()
  const deposited = state.weeklyDepositedUsd
  const pct = target > 0 ? Math.max(0, Math.min(100, (deposited / target) * 100)) : 0
  const toGo = Math.max(0, target - deposited)

  els.topProgressFill.style.width = `${pct.toFixed(1)}%`
  els.topProgressMeta.textContent = `${fmtPct(pct)} · ${fmtUsd(toGo, 0)} finish`
}

function renderTiers(rateInfo){
  els.tiersGrid.innerHTML = ""
  const deposited = state.weeklyDepositedUsd
  const activeId = rateInfo.tierId

  state.tiers.forEach((t) => {
    const done = deposited >= t.max
    const active = t.id === activeId
    const nextMax = t.max
    const prevMin = t.min
    const remaining = Math.max(0, nextMax - deposited)

    const card = document.createElement("article")
    card.className = "card glass inner tier-card" + (active ? " active" : "") + (done ? " done" : "")

    const top = document.createElement("div")
    top.className = "tier-top"

    const left = document.createElement("div")
    const range = document.createElement("div")
    range.className = "tier-range"
    range.textContent = `${fmtUsd(prevMin, 0)}–${fmtUsd(nextMax, 0)}`
    left.appendChild(range)

    const right = document.createElement("div")
    right.className = "tier-rate-big"
    right.textContent = `${trimRate(t.rate)}%`

    top.appendChild(left)
    top.appendChild(right)

    const edit = document.createElement("div")
    edit.className = "tier-edit"
    edit.innerHTML = `
      <div class="tier-edit-row">
        <label>Макс</label>
        <input inputmode="decimal" data-tier="${t.id}" data-field="max" value="${safeNum(t.max)}" />
      </div>
      <div class="tier-edit-row">
        <label>%</label>
        <input inputmode="decimal" data-tier="${t.id}" data-field="rate" value="${safeNum(t.rate)}" />
      </div>
    `

    const status = document.createElement("div")
    status.className = "tier-status"

    const badge = document.createElement("div")
    badge.className = "badge" + (done ? " done" : "")
    badge.innerHTML = done ? `<span class="check"></span><span>Выполнено</span>` : `<span>Осталось</span>`

    const meta = document.createElement("div")
    meta.textContent = done ? "Готово" : `${fmtUsd(remaining, 0)}`

    status.appendChild(badge)
    status.appendChild(meta)

    card.appendChild(top)
    card.appendChild(edit)
    card.appendChild(status)

    els.tiersGrid.appendChild(card)
  })

  els.tiersGrid.querySelectorAll("input[data-tier]").forEach(inp => {
    inp.addEventListener("change", onTierInlineEdit)
    inp.addEventListener("blur", onTierInlineEdit)
  })
}

/* ---------- Months ---------- */

function renderMonths(){
  els.monthsRow.innerHTML = ""
  const byMonth = buildMonthlyHistory()

  if(byMonth.length === 0){
    const empty = document.createElement("div")
    empty.className = "month-card"
    empty.innerHTML = `<div class="month-name">Пока пусто</div><div class="month-row">Добавь депозит, и история появится</div>`
    els.monthsRow.appendChild(empty)
    return
  }

  byMonth.forEach(m => {
    const shown = applyMonthOverride(m)

    const card = document.createElement("div")
    card.className = "month-card"
    card.innerHTML = `
      <div class="month-head">
        <div class="month-name">${shown.title}</div>
        <button class="icon-btn sm month-edit-btn" type="button" title="Редактировать месяц" data-ym="${escapeAttr(shown.ym)}">✎</button>
      </div>
      <div class="month-row"><span>Депозиты</span><b>${shown.count}</b></div>
      <div class="month-row"><span>Сумма</span><b>${fmtUsd(shown.totalUsd, 0)}</b></div>
      <div class="month-row"><span>ЗП</span><b>${fmtUsd(shown.salaryUsd, 2)}</b></div>
    `
    els.monthsRow.appendChild(card)

    const btn = card.querySelector("button[data-ym]")
    if(btn){
      btn.addEventListener("click", (e) => {
        e.preventDefault()
        e.stopPropagation()
        openMonthEditModal(shown.ym, {
          ym: shown.ym,
          title: shown.title,
          count: shown.count,
          totalUsd: shown.totalUsd,
          salaryUsd: shown.salaryUsd
        })
      })
    }
  })
}

function applyMonthOverride(m){
  const ov = getMonthOverride(m.ym)
  const out = { ...m }
  if(ov){
    if(Number.isFinite(num(ov.count))) out.count = Math.trunc(num(ov.count))
    if(Number.isFinite(num(ov.totalUsd))) out.totalUsd = round2(num(ov.totalUsd))
    if(Number.isFinite(num(ov.salaryUsd))) out.salaryUsd = round2(num(ov.salaryUsd))
  }
  return out
}

function getMonthOverride(ym){
  if(!state.monthOverrides || typeof state.monthOverrides !== "object") return null
  const v = state.monthOverrides[ym]
  if(!v || typeof v !== "object") return null
  return v
}

function getComputedMonthByYM(ym){
  const list = buildMonthlyHistory()
  const found = list.find(x => x && x.ym === ym)
  if(found) return found
  return { ym, title: monthTitleFromYM(ym), count: 0, totalUsd: 0, salaryUsd: 0 }
}

async function openMonthEditModal(ym, computed){
  let base = (computed && typeof computed === "object") ? computed : null
  if(!base || base.ym !== ym) base = getComputedMonthByYM(ym)

  const ov = getMonthOverride(ym)

  const startCount = Number.isFinite(num(ov?.count)) ? num(ov.count) : num(base.count)
  const startTotal = Number.isFinite(num(ov?.totalUsd)) ? num(ov.totalUsd) : num(base.totalUsd)
  const startSalary = Number.isFinite(num(ov?.salaryUsd)) ? num(ov.salaryUsd) : num(base.salaryUsd)

  const form = document.createElement("div")
  form.innerHTML = `
    <div class="field">
      <label>Кол-во депозитов</label>
      <input id="mCount" inputmode="numeric" type="number" min="0" step="1" value="${safeNum(startCount)}" />
    </div>
    <div class="field">
      <label>Сумма депозитов за месяц (USD)</label>
      <input id="mTotal" inputmode="decimal" type="number" min="0" step="0.01" value="${safeNum(startTotal)}" />
    </div>
    <div class="field">
      <label>Зарплата за месяц (USD)</label>
      <input id="mSalary" inputmode="decimal" type="number" min="0" step="0.01" value="${safeNum(startSalary)}" />
    </div>
    <div class="hint tiny">Если нужно вернуть авто-расчёт, очисти все поля и сохрани</div>
  `

  const ok = await openModal(`Месяц · ${monthTitleFromYM(ym)}`, form, "Сохранить")
  if(!ok) return

  const rawCount = form.querySelector("#mCount").value
  const rawTotal = form.querySelector("#mTotal").value
  const rawSalary = form.querySelector("#mSalary").value

  const count = rawCount === "" ? null : clampInt(rawCount, 0, 999999999)
  const totalUsd = rawTotal === "" ? null : round2(clamp(num(rawTotal), 0, 999999999))
  const salaryUsd = rawSalary === "" ? null : round2(clamp(num(rawSalary), 0, 999999999))

  const hasAny = (count !== null) || (totalUsd !== null) || (salaryUsd !== null)

  if(!hasAny){
    if(state.monthOverrides && typeof state.monthOverrides === "object"){
      delete state.monthOverrides[ym]
    }
    saveState()
    renderAll()
    toast("Месяц вернулся к авто-расчёту")
    return
  }

  if(!state.monthOverrides || typeof state.monthOverrides !== "object") state.monthOverrides = {}
  state.monthOverrides[ym] = { count, totalUsd, salaryUsd }

  saveState()
  renderAll()
  toast("Месяц обновлен")
}

function buildMonthlyHistory(){
  const deps = Array.isArray(state.deposits) ? state.deposits : []
  const summaries = Array.isArray(state.weeklySummaries) ? state.weeklySummaries : []

  if(deps.length === 0 && summaries.length === 0) return []

  const currentWeekKey = state.lastWeeklyResetKey || getWeekStartKeyMSK()

  const weekMap = new Map()
  for(const d of deps){
    const wk = getWeekStartKeyFromISODateMSK(d.date)
    const rec = weekMap.get(wk) || { weekKey: wk, depositedUsd: 0, depositCount: 0, fromSummary: false }
    rec.depositedUsd += num(d.amountUsd)
    rec.depositCount += 1
    weekMap.set(wk, rec)
  }

  for(const s of summaries){
    const wk = String(s.weekKey || "")
    if(!wk) continue
    if(!weekMap.has(wk)){
      weekMap.set(wk, {
        weekKey: wk,
        depositedUsd: round2(num(s.depositedUsd)),
        depositCount: 0,
        fromSummary: true
      })
    }else{
      const rec = weekMap.get(wk)
      rec.fromSummary = true
      weekMap.set(wk, rec)
    }
  }

  const monthMap = new Map()

  for(const w of weekMap.values()){
    const wk = w.weekKey
    const depositedWeek = round2(num(w.depositedUsd))
    const includeWeek = depositedWeek > 0 || w.fromSummary
    if(!includeWeek) continue

    const snap = getWeekSnapshotForHistory(wk, depositedWeek, currentWeekKey)

    const ym = wk.slice(0, 7)
    const m = monthMap.get(ym) || { ym, depositCount: 0, totalUsd: 0, salaryUsd: 0 }
    m.depositCount += num(w.depositCount)
    m.totalUsd += depositedWeek
    m.salaryUsd += num(snap.salaryUsd)
    monthMap.set(ym, m)
  }

  const arr = Array.from(monthMap.values())
    .sort((a,b) => a.ym.localeCompare(b.ym))
    .slice(-12)

  return arr.map(x => ({
    ym: x.ym,
    title: monthTitleFromYM(x.ym),
    count: Math.trunc(num(x.depositCount)),
    totalUsd: round2(x.totalUsd),
    salaryUsd: round2(x.salaryUsd)
  }))
}

function getWeekSnapshotForHistory(weekKey, depositedUsd, currentWeekKey){
  if(weekKey === currentWeekKey){
    const live = getActiveRateInfo(depositedUsd, state.tiers, state.teamBonus)
    return {
      baseSalary: round2(num(state.baseSalary)),
      tierRate: num(live.tierRate),
      teamBonus: !!state.teamBonus,
      rate: num(live.rate),
      salaryUsd: calcSalaryUsd(state.baseSalary, depositedUsd, live.rate)
    }
  }

  const s = (Array.isArray(state.weeklySummaries) ? state.weeklySummaries : []).find(x => x.weekKey === weekKey)
  if(s){
    const baseSalary = round2(Number.isFinite(num(s.baseSalary)) ? num(s.baseSalary) : num(state.baseSalary))
    const team = !!s.teamBonus
    const tierRate = Number.isFinite(num(s.tierRate)) ? num(s.tierRate) : Math.max(0, num(s.rate) - (team ? 1 : 0))
    const rate = Number.isFinite(num(s.rate)) ? num(s.rate) : (tierRate + (team ? 1 : 0))
    const salaryUsd = round2(baseSalary + depositedUsd * (rate / 100))
    return { baseSalary, tierRate, teamBonus: team, rate, salaryUsd }
  }

  const inf = getActiveRateInfo(depositedUsd, state.tiers, false)
  return {
    baseSalary: round2(num(state.baseSalary)),
    tierRate: num(inf.tierRate),
    teamBonus: false,
    rate: num(inf.rate),
    salaryUsd: calcSalaryUsd(state.baseSalary, depositedUsd, inf.rate)
  }
}

function monthTitleFromYM(ym){
  const [y,m] = ym.split("-").map(Number)
  const d = new Date(y, m-1, 1)
  const months = ["Январь","Февраль","Март","Апрель","Май","Июнь","Июль","Август","Сентябрь","Октябрь","Ноябрь","Декабрь"]
  return `${months[d.getMonth()]} ${d.getFullYear()}`
}

/* ---------- Goals ---------- */

function renderGoals(){
  els.goalsList.innerHTML = ""

  const totalTarget = state.goals.reduce((a,g) => a + (num(g.targetVnd) || 0), 0)
  const totalCurrent = state.goals.reduce((a,g) => a + (num(g.currentVnd) || 0), 0)
  const pct = totalTarget > 0 ? Math.max(0, Math.min(100, (totalCurrent / totalTarget) * 100)) : 0
  els.goalsOverallFill.style.width = `${pct.toFixed(1)}%`

  if(state.goals.length === 0){
    const empty = document.createElement("div")
    empty.className = "goal"
    empty.innerHTML = `<div class="goal-name">Добавь первую цель</div><div class="hint">Цели хранятся в localStorage</div>`
    els.goalsList.appendChild(empty)
    return
  }

  state.goals.forEach(goal => {
    const target = num(goal.targetVnd)
    const current = num(goal.currentVnd)
    const gp = target > 0 ? Math.max(0, Math.min(100, (current / target) * 100)) : 0

    const item = document.createElement("div")
    item.className = "goal"
    item.innerHTML = `
      <div class="goal-top">
        <div class="goal-name">${escapeHtml(goal.name)}</div>
        <div class="goal-actions">
          <button class="btn-oval" data-act="edit-goal" data-id="${goal.id}" type="button" title="Редактировать">✎</button>
          <button class="btn-danger" data-act="del-goal" data-id="${goal.id}" type="button" title="Удалить">✕</button>
        </div>
      </div>
      <div class="goal-bar">
        <div class="goal-fill" style="width:${gp.toFixed(1)}%"></div>
      </div>
      <div class="goal-meta">
        <span><b>${fmtVnd(current)}</b></span>
        <span>из <b>${fmtVnd(target)}</b></span>
      </div>
    `
    els.goalsList.appendChild(item)
  })

  els.goalsList.querySelectorAll("button[data-act]").forEach(btn => {
    btn.addEventListener("click", onGoalAction)
  })
}

/* ---------- Tier editing ---------- */

function onTierInlineEdit(e){
  const tierId = e.target.getAttribute("data-tier")
  const field = e.target.getAttribute("data-field")
  const val = num(e.target.value)

  const tier = state.tiers.find(t => t.id === tierId)
  if(!tier) return

  if(field === "max") tier.max = clamp(val, 0, 999999)
  if(field === "rate") tier.rate = clamp(val, 0, 99)

  normalizeTiers()
  saveState()
  renderAll()
  toast("План обновлен")
}

function normalizeTiers(){
  state.tiers = state.tiers
    .map(t => ({
      ...t,
      min: clamp(num(t.min), 0, 999999),
      max: clamp(num(t.max), 0, 999999),
      rate: clamp(num(t.rate), 0, 99)
    }))
    .sort((a,b) => a.max - b.max)

  let prevMax = 0
  state.tiers = state.tiers.map((t) => {
    const max = Math.max(prevMax, t.max)
    const next = { ...t, min: prevMax, max }
    prevMax = max
    return next
  })
}

/* ---------- Modals ---------- */

async function openDepositModal(){
  const today = toISODate(new Date())
  const form = document.createElement("div")
  form.innerHTML = `
    <div class="field">
      <label>Дата</label>
      <input id="fDate" type="date" value="${today}" />
    </div>
    <div class="field">
      <label>Кол-во депозитов</label>
      <input id="fCount" inputmode="numeric" type="number" min="1" step="1" value="1" />
    </div>
    <div class="field">
      <label>Сумма (USD)</label>
      <input id="fAmount" inputmode="decimal" type="number" min="0" step="0.01" placeholder="Например 100" />
    </div>
  `

  const ok = await openModal("Депозит", form, "Сохранить")
  if(!ok) return

  const date = form.querySelector("#fDate").value || today
  const count = clampInt(form.querySelector("#fCount").value, 1, 999)
  const amount = clamp(num(form.querySelector("#fAmount").value), 0, 999999)

  if(amount <= 0){
    toast("Сумма должна быть больше нуля")
    return
  }

  for(let i = 0; i < count; i++){
    state.deposits.push({
      id: uid(),
      date,
      amountUsd: amount,
      createdAt: Date.now()
    })
  }

  saveState()
  renderAll()
  toast("Депозит успешно сохранен")
}

async function openBalanceModal(){
  const form = document.createElement("div")
  form.innerHTML = `
    <div class="field">
      <label>Баланс (USD)</label>
      <input id="fBal" inputmode="decimal" type="number" min="0" step="0.01" value="${safeNum(state.balanceUsd)}" />
    </div>
    <div class="hint">Баланс это остаток, он автоматически учитывает изменения зарплаты</div>
  `
  const ok = await openModal("Баланс", form, "Сохранить")
  if(!ok) return

  const v = clamp(num(form.querySelector("#fBal").value), 0, 999999999)
  state.balanceUsd = round2(v)
  state.balanceSeeded = true
  saveState()
  renderAll()
  toast("Баланс обновлен")
}

async function openQuickAdjustModal(dir){
  const form = document.createElement("div")
  form.innerHTML = `
    <div class="field">
      <label>Сумма (USD)</label>
      <input id="fAdj" inputmode="decimal" type="number" min="0" step="0.01" placeholder="Например 50" />
    </div>
  `
  const ok = await openModal(dir > 0 ? "Добавить к балансу" : "Снять с баланса", form, "Применить")
  if(!ok) return

  const amt = clamp(num(form.querySelector("#fAdj").value), 0, 999999999)
  if(amt <= 0){
    toast("Сумма должна быть больше нуля")
    return
  }

  if(dir > 0){
    state.balanceUsd = round2(state.balanceUsd + amt)
    toast("Баланс увеличен")
  }else{
    state.balanceUsd = round2(Math.max(0, state.balanceUsd - amt))
    toast("Списание выполнено")
  }

  state.balanceSeeded = true
  saveState()
  renderAll()
}

async function openBaseSalaryModal(){
  const today = toISODate(new Date())

  const form = document.createElement("div")
  form.innerHTML = `
    <div class="field">
      <label>Базовая ставка (USD)</label>
      <input id="fBase" inputmode="decimal" type="number" min="0" step="0.01" value="${safeNum(state.baseSalary)}" />
    </div>
    <div class="hint">Неделя считается по датам депозитов, база не сбрасывается</div>

    <div class="day-deposits">
      <div class="day-deposits-head">
        <div class="day-deposits-title">История депозитов за день</div>
        <input class="day-date" id="dDay" type="date" value="${today}" />
      </div>
      <div class="day-deposits-list" id="dayDepositsList"></div>
      <div class="hint tiny" id="dayDepositsEmpty" style="display:none">За выбранный день депозитов нет</div>
    </div>
  `

  const dayInput = form.querySelector("#dDay")
  const listEl = form.querySelector("#dayDepositsList")
  const emptyEl = form.querySelector("#dayDepositsEmpty")

  const renderDay = () => {
    const d = dayInput.value || today
    renderDailyDepositsList(d, listEl, emptyEl, dayInput)
  }

  dayInput.addEventListener("change", renderDay)
  renderDay()

  const ok = await openModal("База зарплаты", form, "Сохранить")
  if(!ok) return

  state.baseSalary = round2(clamp(num(form.querySelector("#fBase").value), 0, 999999))
  saveState()
  renderAll()
  toast("База обновлена")
}

function renderDailyDepositsList(dayISO, listEl, emptyEl, dayInput){
  listEl.innerHTML = ""

  const rows = state.deposits
    .filter(d => d.date === dayISO)
    .sort((a,b) => (num(a.createdAt) || 0) - (num(b.createdAt) || 0))

  if(rows.length === 0){
    emptyEl.style.display = "block"
    return
  }

  emptyEl.style.display = "none"

  rows.forEach(dep => {
    const row = document.createElement("div")
    row.className = "day-dep-row"

    const left = document.createElement("div")
    left.className = "day-dep-left"

    const dt = document.createElement("div")
    dt.className = "day-dep-date"
    dt.textContent = fmtDateShort(dep.date)

    const sub = document.createElement("div")
    sub.className = "day-dep-sub"
    sub.textContent = "депозит"

    left.appendChild(dt)
    left.appendChild(sub)

    const right = document.createElement("div")
    right.className = "day-dep-right"

    const amt = document.createElement("div")
    amt.className = "day-dep-amt"
    amt.textContent = fmtUsd(dep.amountUsd, 0)

    const btnEdit = document.createElement("button")
    btnEdit.className = "icon-btn sm"
    btnEdit.type = "button"
    btnEdit.title = "Редактировать"
    btnEdit.textContent = "✎"

    const btnDel = document.createElement("button")
    btnDel.className = "icon-btn sm"
    btnDel.type = "button"
    btnDel.title = "Удалить"
    btnDel.textContent = "✕"

    right.appendChild(amt)
    right.appendChild(btnEdit)
    right.appendChild(btnDel)

    row.appendChild(left)
    row.appendChild(right)

    btnDel.addEventListener("click", (e) => {
      e.preventDefault()
      e.stopPropagation()

      deleteDeposit(dep.id)
      saveState()
      renderAll()
      renderDailyDepositsList(dayInput.value || dayISO, listEl, emptyEl, dayInput)
      toast("Депозит удален")
    })

    btnEdit.addEventListener("click", (e) => {
      e.preventDefault()
      e.stopPropagation()

      openInlineEditDeposit(row, dep, () => {
        saveState()
        renderAll()
        renderDailyDepositsList(dayInput.value || dayISO, listEl, emptyEl, dayInput)
        toast("Депозит обновлен")
      })
    })

    listEl.appendChild(row)
  })
}

function openInlineEditDeposit(rowEl, dep, onDone){
  const old = { date: dep.date, amountUsd: num(dep.amountUsd) }

  rowEl.innerHTML = ""

  const wrap = document.createElement("div")
  wrap.className = "day-edit-wrap"

  const dInput = document.createElement("input")
  dInput.type = "date"
  dInput.className = "day-date"
  dInput.value = dep.date

  const aInput = document.createElement("input")
  aInput.type = "number"
  aInput.min = "0"
  aInput.step = "0.01"
  aInput.inputMode = "decimal"
  aInput.className = "day-amt-input"
  aInput.value = safeNum(dep.amountUsd)

  const btnSave = document.createElement("button")
  btnSave.className = "icon-btn sm"
  btnSave.type = "button"
  btnSave.title = "Сохранить"
  btnSave.textContent = "✓"

  const btnCancel = document.createElement("button")
  btnCancel.className = "icon-btn sm"
  btnCancel.type = "button"
  btnCancel.title = "Отмена"
  btnCancel.textContent = "↩"

  wrap.appendChild(dInput)
  wrap.appendChild(aInput)
  wrap.appendChild(btnSave)
  wrap.appendChild(btnCancel)

  rowEl.appendChild(wrap)

  btnCancel.addEventListener("click", (e) => {
    e.preventDefault()
    e.stopPropagation()
    dep.date = old.date
    dep.amountUsd = old.amountUsd
    onDone()
  })

  btnSave.addEventListener("click", (e) => {
    e.preventDefault()
    e.stopPropagation()

    const newDate = dInput.value || old.date
    const newAmt = clamp(num(aInput.value), 0, 999999)

    if(newAmt <= 0){
      toast("Сумма должна быть больше нуля")
      return
    }

    applyDepositEdit(dep.id, newDate, newAmt)
    onDone()
  })
}

function deleteDeposit(id){
  state.deposits = state.deposits.filter(d => d.id !== id)
}

function applyDepositEdit(id, newDate, newAmt){
  const dep = state.deposits.find(d => d.id === id)
  if(!dep) return
  dep.date = newDate
  dep.amountUsd = round2(newAmt)
}

async function openAddGoalModal(){
  const form = document.createElement("div")
  form.innerHTML = `
    <div class="field">
      <label>Название</label>
      <input id="gName" type="text" placeholder="Например Дом" />
    </div>
    <div class="field">
      <label>Сумма цели (VND)</label>
      <input id="gTarget" inputmode="numeric" type="number" min="0" step="1" placeholder="Например 13000000" />
    </div>
    <div class="field">
      <label>Уже накоплено (VND)</label>
      <input id="gCurrent" inputmode="numeric" type="number" min="0" step="1" value="0" />
    </div>
  `
  const ok = await openModal("Добавить цель", form, "Добавить")
  if(!ok) return

  const name = (form.querySelector("#gName").value || "").trim()
  const target = clampInt(form.querySelector("#gTarget").value, 0, 999999999999)
  const current = clampInt(form.querySelector("#gCurrent").value, 0, 999999999999)

  if(!name){
    toast("Название обязательно")
    return
  }
  if(target <= 0){
    toast("Сумма цели должна быть больше нуля")
    return
  }

  state.goals.push({
    id: uid(),
    name,
    targetVnd: target,
    currentVnd: Math.min(current, target)
  })

  saveState()
  renderAll()
  toast("Цель добавлена")
}

async function onGoalAction(e){
  const act = e.currentTarget.getAttribute("data-act")
  const id = e.currentTarget.getAttribute("data-id")
  const goal = state.goals.find(g => g.id === id)
  if(!goal) return

  if(act === "del-goal"){
    state.goals = state.goals.filter(g => g.id !== id)
    saveState()
    renderAll()
    toast("Цель удалена")
    return
  }

  if(act === "edit-goal"){
    const form = document.createElement("div")
    form.innerHTML = `
      <div class="field">
        <label>Название</label>
        <input id="eName" type="text" value="${escapeAttr(goal.name)}" />
      </div>
      <div class="field">
        <label>Сумма цели (VND)</label>
        <input id="eTarget" inputmode="numeric" type="number" min="0" step="1" value="${safeNum(goal.targetVnd)}" />
      </div>
      <div class="field">
        <label>Уже накоплено (VND)</label>
        <input id="eCurrent" inputmode="numeric" type="number" min="0" step="1" value="${safeNum(goal.currentVnd)}" />
      </div>
    `
    const ok = await openModal("Редактировать цель", form, "Сохранить")
    if(!ok) return

    const name = (form.querySelector("#eName").value || "").trim()
    const target = clampInt(form.querySelector("#eTarget").value, 0, 999999999999)
    const current = clampInt(form.querySelector("#eCurrent").value, 0, 999999999999)

    if(!name){
      toast("Название обязательно")
      return
    }
    if(target <= 0){
      toast("Сумма цели должна быть больше нуля")
      return
    }

    goal.name = name
    goal.targetVnd = target
    goal.currentVnd = Math.min(current, target)

    saveState()
    renderAll()
    toast("Цель обновлен")
  }
}

function openModal(title, bodyNode, okText){
  els.modalTitle.textContent = title
  els.modalBody.innerHTML = ""
  els.modalBody.appendChild(bodyNode)
  els.modalOk.textContent = okText || "Сохранить"

  els.modalBackdrop.classList.add("open")
  els.modalBackdrop.setAttribute("aria-hidden", "false")

  return new Promise((resolve) => {
    modalResolve = resolve
    els.modalOk.onclick = () => closeModal(true)
  })
}

function closeModal(ok){
  els.modalBackdrop.classList.remove("open")
  els.modalBackdrop.setAttribute("aria-hidden", "true")

  const r = modalResolve
  modalResolve = null
  modalReject = null
  if(r) r(!!ok)
}

/* ---------- Rates & salary ---------- */

function getActiveRateInfo(weeklyDepositedUsd, tiers, teamBonus){
  const d = num(weeklyDepositedUsd)
  const normalized = [...tiers].sort((a,b) => a.max - b.max)

  let tier = normalized[0]
  for(const t of normalized){
    if(d >= t.min && d <= t.max){
      tier = t
      break
    }
    if(d > t.max) tier = t
  }

  const tierRate = num(tier.rate)
  const add = teamBonus ? 1 : 0
  const rate = tierRate + add

  const tierLabel = "Tier"
  const hint = teamBonus ? `Ставка ${trimRate(tierRate)}% + 1% бонус` : `Ставка ${trimRate(tierRate)}% без бонуса`

  return { rate, tierRate, tierLabel, hint, tierId: tier.id }
}

function calcSalaryUsd(baseSalary, weeklyDepositedUsd, ratePct){
  const base = num(baseSalary)
  const dep = num(weeklyDepositedUsd)
  const rate = num(ratePct) / 100
  return round2(base + dep * rate)
}

function getPlanTargetUsd(){
  const max = Math.max(...state.tiers.map(t => num(t.max) || 0))
  return max > 0 ? max : 3200
}

/* ---------- Time MSK helpers ---------- */

function getWeekStartKeyMSK(){
  const parts = getMSKParts(new Date())
  const y = parts.year
  const mo = parts.month
  const d = parts.day
  const dow = parts.weekdayIndex

  const local = new Date(Date.UTC(y, mo-1, d, 0, 0, 0))
  local.setUTCDate(local.getUTCDate() - dow)

  return `${local.getUTCFullYear()}-${String(local.getUTCMonth()+1).padStart(2,"0")}-${String(local.getUTCDate()).padStart(2,"0")}`
}

function getWeekStartKeyFromISODateMSK(iso){
  const safe = `${iso}T12:00:00Z`
  const parts = getMSKParts(new Date(safe))
  const y = parts.year
  const mo = parts.month
  const d = parts.day
  const dow = parts.weekdayIndex

  const local = new Date(Date.UTC(y, mo-1, d, 0, 0, 0))
  local.setUTCDate(local.getUTCDate() - dow)

  return `${local.getUTCFullYear()}-${String(local.getUTCMonth()+1).padStart(2,"0")}-${String(local.getUTCDate()).padStart(2,"0")}`
}

function getMSKParts(date){
  const dtf = new Intl.DateTimeFormat("ru-RU", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short"
  })

  const parts = dtf.formatToParts(date)
  const year = Number(parts.find(p => p.type === "year").value)
  const month = Number(parts.find(p => p.type === "month").value)
  const day = Number(parts.find(p => p.type === "day").value)
  const wd = (parts.find(p => p.type === "weekday").value || "").toLowerCase()

  const map = { "пн":0, "вт":1, "ср":2, "чт":3, "пт":4, "сб":5, "вс":6 }
  const weekdayIndex = map[wd.slice(0,2)] ?? 0

  return { year, month, day, weekdayIndex }
}

function getDepositsSumForWeek(weekKey){
  const deps = Array.isArray(state.deposits) ? state.deposits : []
  let sum = 0
  for(const d of deps){
    if(getWeekStartKeyFromISODateMSK(d.date) === weekKey){
      sum += num(d.amountUsd)
    }
  }
  return sum
}

/* ---------- Storage ---------- */

function loadState(){
  try{
    const raw = localStorage.getItem(LS_KEY)
    if(!raw) return structuredClone(DEFAULT_STATE)
    const parsed = JSON.parse(raw)
    return deepMerge(structuredClone(DEFAULT_STATE), parsed)
  }catch{
    return structuredClone(DEFAULT_STATE)
  }
}

function saveState(){
  try{
    localStorage.setItem(LS_KEY, JSON.stringify(state))
  }catch{}
}

function deepMerge(base, patch){
  if(typeof base !== "object" || base === null) return patch
  if(typeof patch !== "object" || patch === null) return base

  const out = Array.isArray(base) ? [...base] : { ...base }
  for(const k of Object.keys(patch)){
    if(k in base) out[k] = deepMerge(base[k], patch[k])
    else out[k] = patch[k]
  }
  return out
}

/* ---------- Utils ---------- */

function toast(text){
  const el = els.toast
  el.querySelector(".toast-inner").textContent = text
  el.classList.add("show")
  clearTimeout(toast._t)
  toast._t = setTimeout(() => el.classList.remove("show"), 1800)
}

function uid(){
  return Math.random().toString(16).slice(2) + Date.now().toString(16)
}

function num(v){
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
function clamp(v, a, b){
  return Math.max(a, Math.min(b, num(v)))
}
function clampInt(v, a, b){
  return Math.max(a, Math.min(b, Math.trunc(num(v))))
}
function round2(v){
  return Math.round(num(v) * 100) / 100
}

function fmtUsd(v, decimals=2){
  const n = num(v)
  return `$${n.toFixed(decimals)}`
}
function fmtPct(v){
  return `${num(v).toFixed(1)}%`
}
function trimRate(v){
  const n = num(v)
  if(Number.isInteger(n)) return String(n)
  const s = n.toFixed(2)
  return s.replace(/0+$/,"").replace(/\.$/,"")
}

function fmtVnd(v){
  const n = Math.round(num(v))
  return `${groupDots(n)} VND`
}
function groupDots(n){
  const s = String(Math.abs(n))
  const out = s.replace(/\B(?=(\d{3})+(?!\d))/g, ".")
  return n < 0 ? `-${out}` : out
}

function fmtDateShort(iso){
  const [y,m,d] = String(iso || "").split("-")
  if(!y || !m || !d) return String(iso || "")
  return `${d}.${m}.${String(y).slice(-2)}`
}

function safeNum(v){
  const n = num(v)
  return Number.isFinite(n) ? String(n) : "0"
}

function toISODate(d){
  const x = new Date(d)
  const y = x.getFullYear()
  const m = String(x.getMonth()+1).padStart(2,"0")
  const day = String(x.getDate()).padStart(2,"0")
  return `${y}-${m}-${day}`
}

function escapeHtml(s){
  return String(s)
    .replaceAll("&","&amp;")
    .replaceAll("<","&lt;")
    .replaceAll(">","&gt;")
    .replaceAll('"',"&quot;")
    .replaceAll("'","&#039;")
}
function escapeAttr(s){
  return escapeHtml(s).replaceAll("\n"," ")
}