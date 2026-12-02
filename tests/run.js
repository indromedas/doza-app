/* Тесты расчётов калькулятора. Запуск: node tests/run.js
   Обновить эталон после намеренного изменения доз: node tests/run.js --update

   1. Проверки ключевых сценариев (явные ожидаемые значения).
   2. Снимок всех расчётов вкладки «Амбулаторные формы»: каждый препарат × форма × режим × 6 пациентов.
      Любое изменение дозы, кратности или блокировки покажется как отличие от tests/snapshot.json.
   Тесты проверяют, что код считает так, как задумано. Клиническую верификацию они не заменяют. */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const SNAP = path.join(__dirname, 'snapshot.json');
const SNAP_KITS = path.join(__dirname, 'snapshot-kits.json');

// ---- загрузка кода калькулятора из исходника без браузера ----
function load() {
  const html = fs.readFileSync(path.join(ROOT, 'src', 'dose-calculator.html'), 'utf8');
  const i = html.indexOf('<script>', html.indexOf('<body')) + 8;
  const j = html.indexOf('/* ---------- events ----------', i);
  if (i < 8 || j < 0) throw new Error('Не найден основной скрипт в src/dose-calculator.html');
  const code = html.slice(i, j).replace("(function(){\n'use strict';", '');
  const el = new Proxy(function () {}, {
    get: (t, k) => k === 'value' ? '' : k === 'checked' ? false : k === 'dataset' || k === 'style' ? {} :
      k === 'classList' ? { toggle() {}, add() {}, remove() {} } : (() => el),
    apply: () => el, set: () => true
  });
  const store = {};
  const g = {
    document: { querySelector: () => el, querySelectorAll: () => [], getElementById: () => el, addEventListener() {}, createElement: () => el, documentElement: el },
    localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } },
    location: { hash: '', search: '', pathname: '/' }, history: { replaceState() {} }, matchMedia: () => ({ matches: false }), navigator: {}
  };
  g.window = g;
  const fn = new Function(...Object.keys(g), code + ';return {DRUGS,convert,amt,burnMap,b64e,b64d,APP_VER,smpCalc,SMP,REANIM,ANEST,ABX,REVIEW,revHTML,pedsNorms,TOX,pumpCalc,pumpStep,sig3,pumpTime,pumpConc,buildGIndex,PUMP_DOSE,CHK,chkEval};');
  return fn(...Object.values(g));
}
const C = load();

// ---- пациенты ----
const P = (o) => Object.assign({ ok: true, sex: 'm', h: 175, liver: false, preg: null, crcl: null, crclMethod: null }, o, { ageM: Math.round(o.ageY * 12) });
const PATIENTS = {
  infant: P({ ageY: 0.75, sex: 'f', w: 8.5, h: 71 }),
  child4: P({ ageY: 4, w: 16, h: 104 }),
  child10: P({ ageY: 10, sex: 'f', w: 32, h: 138 }),
  adult: P({ ageY: 35, w: 74, h: 178, crcl: 110, crclMethod: 'cg', scrU: 80 }),
  old82: P({ ageY: 82, sex: 'f', w: 55, h: 160, crcl: 28, crclMethod: 'cg', scrU: 140 }),
  renal12: P({ ageY: 70, w: 70, crcl: 12, crclMethod: 'cg', scrU: 400 })
};
const drug = id => { const d = C.DRUGS.find(x => x.id === id); if (!d) throw new Error('нет препарата ' + id); return d; };
function run(id, formId, mode, p) {
  const d = drug(id), f = d.forms.find(x => x.id === formId) || d.forms[0];
  const r = d.calc(p, f, mode);
  const stop = r.msgs.find(m => m.lvl === 'stop');
  if (stop || r.doseMin == null) return { stop: stop ? stop.t : 'нет дозы' };
  const c = C.convert(f, r.doseMin, r.doseMax);
  return { dose: [r.doseMin, r.doseMax], times: r.timesMax, freq: r.freq, amount: C.amt(f, c.a, c.b).replace(/ /g, ' '), fit: c.fit };
}

// ---- 1. ключевые сценарии ----
let fails = 0, passed = 0;
function check(name, got, want) {
  const ok = Object.entries(want).every(([k, v]) => JSON.stringify(got[k]) === JSON.stringify(v));
  if (ok) passed++; else { fails++; console.log('✗ ' + name + '\n   ожидалось ' + JSON.stringify(want) + '\n   получено  ' + JSON.stringify(got)); }
}
const isStop = (name, got) => { if (got.stop) passed++; else { fails++; console.log('✗ ' + name + ': ожидалась блокировка, получено ' + JSON.stringify(got)); } };

const A = PATIENTS.adult, O = PATIENTS.old82, K = PATIENTS.renal12;
// апиксабан при ФП: ≥ 2 критериев (возраст ≥ 80, масса ≤ 60, креатинин ≥ 133) → 2,5 мг × 2
check('апиксабан ФП, взрослый', run('at_apixaban', 't5', 'af', A), { dose: [5, 5], times: 2 });
check('апиксабан ФП, 82 года 55 кг креатинин 140', run('at_apixaban', 't2_5', 'af', O), { dose: [2.5, 2.5], times: 2 });
check('апиксабан ТГВ дни 1–7', run('at_apixaban', 't5', 'vte', A), { dose: [10, 10], times: 2 });
isStop('апиксабан при КК 12', run('at_apixaban', 't5', 'af', K));
// ривароксабан
check('ривароксабан ФП', run('at_rivaroxaban', 't20', 'af', A), { dose: [20, 20], times: 1 });
check('ривароксабан ФП, КК 28', run('at_rivaroxaban', 't15', 'af', O), { dose: [15, 15], times: 1 });
check('ривароксабан ТГВ дни 1–21', run('at_rivaroxaban', 't15', 'vte', A), { dose: [15, 15], times: 2 });
isStop('ривароксабан при КК 12', run('at_rivaroxaban', 't20', 'af', K));
// дабигатран
check('дабигатран ФП', run('at_dabigatran', 't150', 'af', A), { dose: [150, 150], times: 2 });
check('дабигатран ФП, 80 лет', run('at_dabigatran', 't110', 'af', P({ ageY: 80, w: 70, crcl: 60, crclMethod: 'cg' })), { dose: [110, 110], times: 2 });
isStop('дабигатран при КК 28', run('at_dabigatran', 't150', 'af', O));
// эдоксабан
check('эдоксабан ФП', run('at_edoxaban', 't60', 'af', A), { dose: [60, 60], times: 1 });
check('эдоксабан ФП, масса 55', run('at_edoxaban', 't30', 'af', O), { dose: [30, 30], times: 1 });
// эноксапарин
check('эноксапарин лечение 74 кг', run('at_enoxaparin', 'syr', 'tx', A), { dose: [74, 74], times: 2, amount: '0,7 мл' });
check('эноксапарин лечение, КК 28 → 1 раз', run('at_enoxaparin', 'syr', 'tx', O), { dose: [55, 55], times: 1 });
check('эноксапарин профилактика высокий риск', run('at_enoxaparin', 'syr', 'p_high', A), { dose: [40, 40], amount: '0,4 мл' });
check('эноксапарин профилактика, КК 28 → 20 мг', run('at_enoxaparin', 'syr', 'p_high', O), { dose: [20, 20] });
// надропарин, далтепарин, фондапаринукс — весовые группы
check('надропарин лечение 74 кг → 0,7 мл', run('at_nadroparin', 'syr', 'tx', A), { amount: '0,7 мл', times: 2 });
isStop('надропарин лечение при КК 28', run('at_nadroparin', 'syr', 'tx', O));
check('далтепарин лечение 74 кг → 15 000 МЕ', run('at_dalteparin', 'c25', 'tx', A), { dose: [15000, 15000], amount: '0,6 мл' });
check('далтепарин лечение 55 кг → 10 000 МЕ', run('at_dalteparin', 'c25', 'tx', O), { dose: [10000, 10000] });
check('фондапаринукс лечение 74 кг → 7,5 мг', run('at_fondaparinux', 't12', 'tx', A), { dose: [7.5, 7.5], amount: '0,6 мл' });
check('фондапаринукс лечение 120 кг → 10 мг', run('at_fondaparinux', 't12', 'tx', P({ ageY: 50, w: 120, crcl: 90, crclMethod: 'cg' })), { dose: [10, 10] });
check('фондапаринукс лечение 45 кг → 5 мг', run('at_fondaparinux', 't12', 'tx', P({ ageY: 50, w: 45, crcl: 90, crclMethod: 'cg' })), { dose: [5, 5] });
// исправления по сверке с РЛС 28.11.2026
check('надропарин ортопедия 50,5 кг → 0,2 мл (группа < 51 кг)', run('at_nadroparin', 'syr', 'p_ortho', P({ ageY: 50, w: 50.5 })), { amount: '0,2 мл' });
check('надропарин ортопедия 51 кг → 0,3 мл', run('at_nadroparin', 'syr', 'p_ortho', P({ ageY: 50, w: 51 })), { amount: '0,3 мл' });
check('надропарин постельный режим 70 кг → 0,4 мл', run('at_nadroparin', 'syr', 'p_med', P({ ageY: 50, w: 70 })), { amount: '0,4 мл' });
check('надропарин постельный режим 71 кг → 0,6 мл', run('at_nadroparin', 'syr', 'p_med', P({ ageY: 50, w: 71 })), { amount: '0,6 мл' });
isStop('фондапаринукс профилактика при КК 40 (нужно 1,5 мг)', run('at_fondaparinux', 'p25', 'proph', P({ ageY: 70, w: 70, crcl: 40, crclMethod: 'cg' })));
check('фондапаринукс ОКС при КК 40 — без коррекции', run('at_fondaparinux', 'p25', 'acs', P({ ageY: 70, w: 70, crcl: 40, crclMethod: 'cg' })), { dose: [2.5, 2.5] });
isStop('фондапаринукс при КК 15', run('at_fondaparinux', 'p25', 'acs', P({ ageY: 70, w: 70, crcl: 15, crclMethod: 'cg' })));
check('варфарин старт 5 мг и у 82-летней', run('at_warfarin', 't2_5', 'std', O), { dose: [5, 5], amount: '2 таблетки' });
// антиагреганты
check('тикагрелор нагрузочная', run('at_ticagrelor', 't90', 'load', A), { dose: [180, 180], amount: '2 таблетки' });
check('прасугрел поддерживающая, масса 55', run('at_prasugrel', 't5', 'maint', P({ ageY: 60, w: 55 })), { dose: [5, 5] });
// дети: антитромботики не считаются
for (const id of C.DRUGS.filter(d => d.id.startsWith('at_')).map(d => d.id)) {
  const d = drug(id);
  isStop(id + ' у ребёнка 10 лет', run(id, d.forms[0].id, d.modes ? d.modes[0].id : null, PATIENTS.child10));
}
// площадь ожога: области в сумме дают 100% в любом возрасте
for (const age of [0, 0.5, 2, 4, 7, 12, 14.9, 15, 40]) {
  const s = C.burnMap(age).v.reduce((a, b) => a + b, 0);
  check('площадь тела = 100% в ' + age + ' лет', { s: Math.round(s * 10) / 10 }, { s: 100 });
}
// ссылка на расчёт: кодирование туда и обратно, включая кириллицу
const sample = JSON.stringify({ t: 'main', i: 'at_apixaban', p: { y: '82', w: '55,5', note: 'проверка' } });
check('ссылка: кодирование и раскодирование', { back: C.b64d(C.b64e(sample)) }, { back: sample });
check('ссылка: только безопасные символы', { ok: /^[A-Za-z0-9_-]+$/.test(C.b64e(sample)) }, { ok: true });

// СМП: сверка с РЛС 28.11.2026
{
  const dx = C.SMP.find(d => d.id === 'dexamethasone'), reg = dx.regs.find(r => r.id === 'em');
  const r = C.smpCalc(dx, dx.forms[0], reg, Object.assign({}, PATIENTS.child10));
  check('дексаметазон ребёнку 32 кг — разовая 0,89–5,33 мг (РЛС 0,028–0,167 мг/кг)', { lo: Math.round(r.lo * 100) / 100, hi: Math.round(r.hi * 100) / 100 }, { lo: 0.89, hi: 5.33 });
}

// Пуролаза: таблица инструкции (РЛС 28.11.2026)
{
  const pu = C.SMP.find(d => d.id === 'prourokinase');
  const rows = (reg, w) => { const r = C.smpCalc(pu, pu.forms[0], pu.regs.find(x => x.id === reg), P({ ageY: 60, w })); return r.rows.map(x => x.v.replace(/ /g, ' ')); };
  for (const [w, sec] of [[60, '0 МЕ'], [61, '1 000 000 МЕ'], [74, '1 000 000 МЕ'], [76, '2 000 000 МЕ'], [100, '3 000 000 МЕ'], [120, '4 000 000 МЕ']])
    check(`Пуролаза двойной болюс, ${w} кг → второй ${sec}`, { second: rows('db', w)[1] }, { second: sec });
  check('Пуролаза болюс+инфузия 55 кг → инфузия 3,5 млн', { inf: rows('bi', 55)[1] }, { inf: '3 500 000 МЕ' });
  check('Пуролаза болюс+инфузия 74 кг → инфузия 4 млн', { inf: rows('bi', 74)[1] }, { inf: '4 000 000 МЕ' });
  check('Пуролаза болюс+инфузия 90 кг → инфузия 6 млн', { inf: rows('bi', 90)[1] }, { inf: '6 000 000 МЕ' });
}

// ---- 1б. статус сверки с РЛС у каждой карточки ----
{
  const ids = new Set([...C.DRUGS, ...C.SMP, ...C.REANIM, ...C.ANEST, ...C.ABX].map(d => d.id));
  const stray = Object.keys(C.REVIEW).filter(id => !ids.has(id));
  check('сверка: каждая запись REVIEW относится к существующей карточке', stray, []);
  const bad = Object.entries(C.REVIEW).filter(([, v]) => !['part', 'alt', 'no', 'ref'].includes(v[0]) || (v[0] !== 'ref' && !v[1]));
  check('сверка: у каждой записи есть статус и пояснение', bad.map(b => b[0]), []);
  const no = Object.keys(C.REVIEW).filter(id => C.REVIEW[id][0] === 'no').sort();
  check('сверка: не сверенные с РЛС', no, ['amoxiclav', 'at_dalteparin', 'at_edoxaban', 'ceftriaxone', 'dimetindene', 'loratadine', 'sterofundin', 'sugammadex']);
  check('сверка: строка у сверенного препарата', /rev-ok.*Сверено с инструкцией в РЛС 28\.11\.2026\./.test(C.revHTML('ibuprofen')), true);
  check('сверка: строка у несверенного препарата', /rev-no.*Проверьте по инструкции в упаковке/.test(C.revHTML('at_edoxaban')), true);
}

// ---- 1в. детские нормы (ERC 2025, Table 2) и антидоты ----
{
  const pick = o => [o.rrLo, o.rrHi, o.hrLo, o.hrHi, o.sbp50, o.sbp10, o.sbp5, o.map50, o.map10, o.map5];
  check('нормы ERC: 1 месяц', pick(C.pedsNorms(1)), [25, 60, 110, 180, 75, 55, 50, 55, 45, 40]);
  check('нормы ERC: 1 год', pick(C.pedsNorms(12)), [20, 50, 100, 170, 95, 75, 70, 70, 55, 50]);
  check('нормы ERC: 5 лет', pick(C.pedsNorms(60)), [17, 30, 70, 140, 100, 80, 75, 75, 60, 55]);
  check('нормы ERC: 18 лет', pick(C.pedsNorms(216)), [12, 20, 60, 100, 120, 105, 90, 75, 65, 60]);
  check('нормы ERC: 3 года — промежуточные', [C.pedsNorms(36).hrHi, C.pedsNorms(36).rrHi], [153, 37]);
  check('нормы ERC: новорождённый — значения 1 месяца с пометкой', [C.pedsNorms(0).hrHi, C.pedsNorms(0).under], [180, true]);
  const ids = new Set([...C.SMP, ...C.REANIM].map(d => d.id));
  const miss = C.TOX.flatMap(t => t.a.map(a => a[1])).filter(id => !ids.has(id));
  check('антидоты: каждая кнопка ведёт на карточку укладки', miss, []);
  check('антидоты: у каждого отравления есть источник РЛС', C.TOX.filter(t => !/РЛС/.test(t.s)).map(t => t.p), []);
}

// ---- 1г. перфузор ----
{
  const R3 = v => v == null ? v : Math.round(v * 1e6) / 1e6;
  const rate = (amt, amtU, vol, dose, doseU, w) => { const r = C.pumpCalc({ mode: 'rate', amt, amtU, vol, dose, doseU, w }); return r.err ? 'СТОП' : r.need ? 'НЕТ ДАННЫХ' : R3(r.mlh); };
  const back = (amt, amtU, vol, mlh, doseU, w) => { const r = C.pumpCalc({ mode: 'dose', amt, amtU, vol, rate: mlh, doseU, w }); return r.err ? 'СТОП' : r.need ? 'НЕТ ДАННЫХ' : R3(r.dose); };
  check('перфузор: 200 мг в 50 мл, 5 мкг/кг/мин, 70 кг', rate(200, 'mg', 50, 5, 'mcgkgmin', 70), 5.25);
  check('перфузор: 4 мг в 50 мл, 0,1 мкг/кг/мин, 80 кг', rate(4, 'mg', 50, 0.1, 'mcgkgmin', 80), 6);
  check('перфузор: 500 мкг в 50 мл, 50 нг/кг/мин, 60 кг', rate(500, 'mcg', 50, 50, 'ngkgmin', 60), 18);
  check('перфузор: 50 ЕД в 50 мл, 0,1 ЕД/кг/ч, 70 кг', rate(50, 'u', 50, 0.1, 'ukgh', 70), 7);
  check('перфузор: 20000 ЕД в 20 мл, 1000 ЕД/ч', rate(20000, 'u', 20, 1000, 'uh', null), 1);
  check('перфузор: 1 г в 50 мл, 4 мг/кг/ч, 75 кг', rate(1, 'g', 50, 4, 'mgkgh', 75), 15);
  check('перфузор: 100 мг в 50 мл, 2 мг/ч', rate(100, 'mg', 50, 2, 'mgh', null), 1);
  check('перфузор: 50 мг в 50 мл, 10 мкг/мин', rate(50, 'mg', 50, 10, 'mcgmin', null), 0.6);
  check('перфузор: 900 мг в 500 мл, 1 мг/мин', R3(rate(900, 'mg', 500, 1, 'mgmin', null)), 33.333333);
  check('перфузор: обратно 5,25 мл/ч → 5 мкг/кг/мин', back(200, 'mg', 50, 5.25, 'mcgkgmin', 70), 5);
  for (const u of Object.keys(C.PUMP_DOSE)) { const a = C.PUMP_DOSE[u].t === 'u' ? 'u' : 'mg'; check('перфузор: туда и обратно ' + u, back(40, a, 50, C.pumpCalc({ mode: 'rate', amt: 40, amtU: a, vol: 50, dose: 0.37, doseU: u, w: 63.5 }).mlh, u, 63.5), 0.37); }
  check('перфузор: мг и ЕД не смешиваются', [rate(50, 'mg', 50, 1, 'uh', 70), rate(50, 'u', 50, 1, 'mgh', 70)], ['СТОП', 'СТОП']);
  check('перфузор: без веса доза на кг не считается', [rate(200, 'mg', 50, 5, 'mcgkgmin', null), rate(200, 'mg', 50, 5, 'mcgkgmin', 0)], ['НЕТ ДАННЫХ', 'НЕТ ДАННЫХ']);
  check('перфузор: ноль, минус, пусто и не число', [rate(0, 'mg', 50, 5, 'mgh'), rate(200, 'mg', -1, 5, 'mgh'), rate(200, 'mg', 50, null, 'mgh'), rate(NaN, 'mg', 50, 5, 'mgh')], ['НЕТ ДАННЫХ', 'НЕТ ДАННЫХ', 'НЕТ ДАННЫХ', 'НЕТ ДАННЫХ']);
  check('перфузор: шаг насоса', [C.pumpStep(5.25), C.pumpStep(0.123), C.pumpStep(33.333)], [5.3, 0.12, 33.3]);
  check('перфузор: малые дозы не теряются', [C.sig3(0.0125), C.sig3(0.000375), C.sig3(5), C.sig3(1234.5)].map(x => x.replace(/\s/g, '')), ['0,0125', '0,000375', '5', '1235']);
  check('перфузор: время', [C.pumpTime(9.5238), C.pumpTime(0.25), C.pumpTime(2)].map(x => x.replace(/\s/g, ' ').trim()), ['9 ч 31 мин', '15 мин', '2 ч']);
  const idx = C.buildGIndex(), has = q => idx.some(o => q.split(' ').every(x => o.kw.includes(x)));
  check('поиск: перфузор, детские нормы, отравления', [has('перфузор'), has('титрование'), has('детские нормы'), has('отравление опиоиды')], [true, true, true, true]);
}

// ---- 1е. чек-листы ----
{
  const L = id => C.CHK.find(c => c.id === id);
  const cnt = (id, k) => L(id).groups.filter(g => g.k === k).reduce((a, g) => a + g.items.length, 0);
  check('чек-листы: 5 листов', C.CHK.map(c => c.id).join(','), 'stemi,anaph,intub,fever,refuse');
  check('интубация: прогноз — 26 признаков в 5 группах (ФАР, прил. 23)', cnt('intub', 'warn'), 26);
  check('интубация: подготовка, оборудование, препараты, планы — 24 шага', cnt('intub', 'do'), 24);
  check('ТЛТ: 4 условия', cnt('stemi', 'need'), 4);
  check('ТЛТ: 7 абсолютных противопоказаний (КР 2024, с. 37)', cnt('stemi', 'stop'), 7);
  check('ТЛТ: 8 относительных противопоказаний', cnt('stemi', 'warn'), 8);
  check('у каждого пункта есть ссылка на место в источнике', C.CHK.every(c => c.groups.every(g => g.items.every(it => it.length === 2 && it[1].length > 2))), true);
  check('у каждого листа есть источник', C.CHK.every(c => c.src && c.src.length > 30), true);
  const ev = (id, on) => { const r = C.chkEval(L(id), on); return r.lvl + '|' + r.text; };
  check('ТЛТ: ничего не отмечено', ev('stemi', {}), 'null|');
  check('ТЛТ: все условия', ev('stemi', { '0:0': 1, '0:1': 1, '0:2': 1, '0:3': 1 }), 'ok|Условия для ТЛТ по КР отмечены');
  check('ТЛТ: часть условий', ev('stemi', { '0:0': 1, '0:2': 1 }), 'warn|Отмечено условий: 2 из 4');
  check('ТЛТ: абсолютное противопоказание сильнее условий', ev('stemi', { '0:0': 1, '0:1': 1, '0:2': 1, '0:3': 1, '1:5': 1 }), 'stop|Отмечено абсолютное противопоказание к ТЛТ');
  check('ТЛТ: относительное противопоказание', ev('stemi', { '0:0': 1, '0:1': 1, '0:2': 1, '0:3': 1, '2:1': 1 }), 'warn|Есть относительное противопоказание — решение врача');
  check('ТЛТ: только шаги — без оценки', ev('stemi', { '3:0': 1 }), 'null|');
  check('лихорадка: высокий риск ТБИ', ev('fever', { '0:0': 1 }), 'stop|Критерий высокого риска ТБИ');
  check('интубация: признак трудной ларингоскопии', ev('intub', { '2:0': 1 }), 'warn|Прогноз: трудная ларингоскопия');
  check('лихорадка: средняя тяжесть', ev('fever', { '2:1': 1 }), 'warn|Признак состояния средней тяжести');
}

// ---- 2. снимок всех расчётов ----
const snap = {};
for (const d of C.DRUGS) for (const m of (d.modes || [{ id: null }])) for (const f of d.forms) for (const [pn, p] of Object.entries(PATIENTS)) {
  let out;
  try { out = run(d.id, f.id, m.id, p); } catch (e) { out = { error: e.message }; }
  snap[[d.id, m.id || '-', f.id, pn].join('|')] = out.stop ? 'STOP: ' + out.stop : out.error ? 'ERROR: ' + out.error : `${out.dose.join('–')} → ${out.amount} ${out.freq} [${out.fit}]`;
}
const errors = Object.entries(snap).filter(([, v]) => v.startsWith('ERROR'));
errors.forEach(([k, v]) => { fails++; console.log('✗ сбой расчёта ' + k + ': ' + v); });

if (process.argv.includes('--update') || !fs.existsSync(SNAP)) {
  fs.writeFileSync(SNAP, JSON.stringify(snap, null, 1) + '\n');
  console.log('Эталон записан: ' + Object.keys(snap).length + ' расчётов.');
} else {
  const old = JSON.parse(fs.readFileSync(SNAP, 'utf8'));
  const keys = new Set([...Object.keys(old), ...Object.keys(snap)]);
  let diff = 0;
  for (const k of keys) if (old[k] !== snap[k]) {
    if (++diff <= 30) console.log('≠ ' + k + '\n   было:  ' + (old[k] ?? '—') + '\n   стало: ' + (snap[k] ?? '—'));
  }
  if (diff) { fails++; console.log(`Изменилось ${diff} расчётов. Если это намеренно — проверьте и запустите: node tests/run.js --update`); }
  else passed++;
}
// ---- 3. снимок укладок: СМП, реанимационная укладка, АиР, антибиотики в/в ----
const fmt = v => v == null ? '—' : Math.round(v * 1000) / 1000;
function kitOut(d, f, reg, p) {
  const r = C.smpCalc(d, f, reg, Object.assign({}, p));
  const stop = r.msgs.find(m => m.lvl === 'stop');
  if (stop) return 'STOP: ' + stop.t;
  if (r.kind === 'bolus') return `${fmt(r.lo)}–${fmt(r.hi)} ${r.u}${r.freq ? ' · ' + r.freq : ''}${r.maxT ? ' · макс ' + r.maxT : ''}`;
  if (r.kind === 'inf') return `инфузия ${fmt(r.inf.mlhLo)}–${fmt(r.inf.mlhHi)} мл/ч`;
  if (r.kind === 'custom') return 'расчёт: ' + (r.rows || []).map(x => x.k + ' ' + x.v).join('; ');
  return 'справка';
}
const kitSnap = {};
for (const [name, list] of [['smp', C.SMP], ['rean', C.REANIM], ['anest', C.ANEST], ['abx', C.ABX]]) {
  for (const d of list) for (const f of d.forms) {
    const regs = (d.regs || []).filter(g => !g.f || g.f.includes(f.id));
    for (const reg of (regs.length ? regs : [null])) for (const [pn, p] of Object.entries(PATIENTS)) {
      let out; try { out = kitOut(d, f, reg, p); } catch (e) { out = 'ERROR: ' + e.message; }
      kitSnap[[name, d.id, f.id, reg ? reg.id : '-', pn].join('|')] = String(out).replace(/ /g, ' ');
    }
  }
}
Object.entries(kitSnap).filter(([, v]) => v.startsWith('ERROR')).forEach(([k, v]) => { fails++; console.log('✗ сбой расчёта ' + k + ': ' + v); });
if (process.argv.includes('--update') || !fs.existsSync(SNAP_KITS)) {
  fs.writeFileSync(SNAP_KITS, JSON.stringify(kitSnap, null, 1) + '\n');
  console.log('Эталон укладок записан: ' + Object.keys(kitSnap).length + ' расчётов.');
} else {
  const old = JSON.parse(fs.readFileSync(SNAP_KITS, 'utf8'));
  let diff = 0;
  for (const k of new Set([...Object.keys(old), ...Object.keys(kitSnap)])) if (old[k] !== kitSnap[k]) {
    if (++diff <= 30) console.log('≠ ' + k + '\n   было:  ' + (old[k] ?? '—') + '\n   стало: ' + (kitSnap[k] ?? '—'));
  }
  if (diff) { fails++; console.log(`Изменилось ${diff} расчётов укладок. Если это намеренно — node tests/run.js --update`); } else passed++;
}

console.log(`\n${fails ? 'ОШИБКИ' : 'OK'}: проверок пройдено ${passed}, не пройдено ${fails}. Расчётов в снимке: ${Object.keys(snap).length} + укладки ${Object.keys(kitSnap).length}.`);
process.exit(fails ? 1 : 0);
