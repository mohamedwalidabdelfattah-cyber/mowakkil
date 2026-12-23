// web/js/doc-templates-eg-kit.js
// أدوات بناء الصيغ المصرية: كل نوع ورق (صحيفة دعوى، إنذار، بلاغ، مذكرة، عقد، طلب، إقرار)
// له هيكل ثابت، والصيغة بتحدد الجزء الخاص بيها بس. ده بيخلّي الشكل الرسمي واحد في كل الصيغ.
// الخانات: {{key}} — والخانة الفاضية بتطلع نقط وقت التعبئة.

export const F = {
  court:    { k: 'court', label: 'المحكمة والدائرة', src: 'case.court', placeholder: 'محكمة شمال القاهرة الابتدائية — الدائرة ...' },
  caseNo:   { k: 'case_no', label: 'رقم الدعوى وسنتها', src: 'case.number', placeholder: '1234 لسنة 2026' },
  session:  { k: 'session', label: 'تاريخ الجلسة', type: 'date', src: 'case.next_session' },
  lawyer:   { k: 'lawyer', label: 'المحامي / المكتب (الموطن المختار)', src: 'office.name' },
  lawyerAddr: { k: 'lawyer_addr', label: 'عنوان المكتب', src: 'office.address' },
  date:     { k: 'date', label: 'التاريخ', type: 'date', src: 'today' },
  place:    { k: 'place', label: 'مكان التحرير', placeholder: 'القاهرة' },
  claim:    { k: 'claim', label: 'المبلغ المطالب به (رقماً)', type: 'number', src: 'case.claim' },
  claimWords: { k: 'claim_words', label: 'المبلغ بالحروف' },
  extra:    { k: 'extra', label: 'وقائع أو تفاصيل إضافية', type: 'textarea', optional: true, placeholder: 'اتركها فاضية لو مفيش' },
  docs:     { k: 'docs', label: 'المستندات المرفقة', type: 'textarea', optional: true, placeholder: '1- صورة ... 2- أصل ...' },
};

/** طرف: p1 = الموكل (بيتملى من الموكل)، p2 = الخصم (اسمه من القضية) */
export const party = (p, role, { id = true, job = false } = {}) => [
  { k: `${p}_name`, label: `اسم ${role}`, src: p === 'p1' ? 'client.name' : (p === 'p2' ? 'case.opponent' : undefined) },
  ...(id ? [{ k: `${p}_id`, label: `الرقم القومي (${role})`, src: p === 'p1' ? 'client.national_id' : undefined }] : []),
  ...(job ? [{ k: `${p}_job`, label: `مهنة ${role}` }] : []),
  { k: `${p}_address`, label: `عنوان ${role}`, src: p === 'p1' ? 'client.address' : undefined },
].map(f => (f.src ? f : (({ src, ...rest }) => rest)(f)));

const who = (p, { id = true, job = false } = {}) =>
  `السيد/ {{${p}_name}}${job ? '، ومهنته {{' + p + '_job}}' : ''}${id ? '، رقم قومي {{' + p + '_id}}' : ''}، والمقيم في {{${p}_address}}`;

const SIGN_LAWYER = `
وكيل الطالب
المحامي/ {{lawyer}}`;

const uniq = arr => {
  const seen = new Set();
  return arr.filter(f => (seen.has(f.k) ? false : (seen.add(f.k), true)));
};

// ============================================================ صحيفة دعوى (بإعلان على يد محضر)
// facts / grounds / requests: نص ثابت خاص بالدعوى (ممكن فيه {{خانات}} من more)
export function claim({ id, cat, title, desc, court = 'المحكمة', subject, facts, grounds, requests, more = [], basis, tags,
  p1 = 'المدعي', p2 = 'المدعى عليه', p1job = false, urgent = false }) {
  return {
    id, cat, title, desc, basis, tags, status: 'review',
    fields: uniq([F.court, ...party('p1', p1, { job: p1job }), F.lawyer, ...party('p2', p2, { id: false }), ...more, F.extra, F.docs]),
    body: `صحيفة ${subject}

إنه في يوم ................ الموافق ..../..../........
بناءً على طلب ${who('p1', { job: p1job })}، ومحله المختار مكتب الأستاذ/ {{lawyer}} المحامي.          (${p1})

أنا ................ محضر محكمة ................ قد انتقلت وأعلنت:
${who('p2', { id: false })}.          (${p2})

الموضوع
${facts}
{{extra}}

${grounds ? `السند القانوني\n${grounds}\n` : ''}
بناءً عليه
أنا المحضر سالف الذكر قد انتقلت وأعلنت المعلن إليه بصورة من هذه الصحيفة، وكلفته بالحضور أمام {{court}} الكائن مقرها ................ ${urgent ? '(دائرة الأمور المستعجلة) ' : ''}بجلستها التي ستنعقد علناً يوم ................ الموافق ..../..../........ من الساعة الثامنة صباحاً وما بعدها، ليسمع الحكم ${urgent ? 'بصفة مستعجلة ' : ''}عليه بـ:
${requests}
مع إلزامه المصروفات ومقابل أتعاب المحاماة${urgent ? '، وتنفيذ الحكم بموجب مسودته الأصلية وبغير إعلان' : '، وشمول الحكم بالنفاذ المعجل بلا كفالة'}.
مع حفظ كافة حقوق الطالب الأخرى أياً كانت.

المستندات: {{docs}}

ولأجل العلم ..
${SIGN_LAWYER}`,
  };
}

// ============================================================ صحيفة طعن (استئناف/معارضة/التماس) — بتتودع قلم الكتاب
export function appealDoc({ id, cat = 'appeals', title, desc, head, subject, reasons, requests, more = [], basis, tags,
  p1 = 'المستأنف', p2 = 'المستأنف ضده', court = 'محكمة الاستئناف' }) {
  return {
    id, cat, title, desc, basis, tags, status: 'review',
    fields: uniq([
      { k: 'court', label: `${court} المختصة`, placeholder: `${court} ...` },
      ...party('p1', p1), F.lawyer, ...party('p2', p2, { id: false }),
      { k: 'judgment_no', label: 'رقم الحكم المطعون فيه وسنته', src: 'case.number' },
      { k: 'judgment_court', label: 'المحكمة التي أصدرت الحكم', src: 'case.court' },
      { k: 'judgment_date', label: 'تاريخ صدور الحكم', type: 'date' },
      { k: 'judgment_text', label: 'منطوق الحكم المطعون فيه', type: 'textarea' },
      ...more, F.extra,
    ]),
    body: `${head}

السيد الأستاذ المستشار/ رئيس {{court}}
تحية طيبة وبعد،،

مقدمه لسيادتكم ${who('p1')}، ومحله المختار مكتب الأستاذ/ {{lawyer}} المحامي.          (${p1})

ضـــد

${who('p2', { id: false })}.          (${p2})

وذلك ${subject} في الحكم الصادر من {{judgment_court}} في الدعوى رقم {{judgment_no}} بجلسة {{judgment_date}}، والقاضي منطوقه:
«{{judgment_text}}»

الوقائع
{{extra}}

أسباب الطعن
${reasons}

بناءً عليه
يلتمس ${p1}:
${requests}
مع إلزام ${p2} المصروفات ومقابل أتعاب المحاماة عن درجتي التقاضي.
${SIGN_LAWYER.replace('وكيل الطالب', 'وكيل ' + p1)}`,
  };
}

// ============================================================ إنذار رسمي على يد محضر
export function notice({ id, cat = 'notices', title, desc, subject, facts, demand, consequence, more = [], basis, tags,
  p1 = 'المنذر', p2 = 'المنذر إليه' }) {
  return {
    id, cat, title, desc, basis, tags, status: 'review',
    fields: uniq([...party('p1', p1), F.lawyer, ...party('p2', p2, { id: false }), ...more, F.extra]),
    body: `إنذار رسمي على يد محضر
(${subject})

إنه في يوم ................ الموافق ..../..../........
بناءً على طلب ${who('p1')}، ومحله المختار مكتب الأستاذ/ {{lawyer}} المحامي.          (${p1})

أنا ................ محضر محكمة ................ قد انتقلت وأعلنت وأنذرت:
${who('p2', { id: false })}.          (${p2})

وأنذرته بالآتي
${facts}
{{extra}}

بناءً عليه
أنا المحضر سالف الذكر قد انتقلت وأعلنت المنذر إليه بصورة من هذا الإنذار، ونبهت عليه ${demand}،
${consequence || 'وإلا سيضطر الطالب لاتخاذ كافة الإجراءات القانونية لحفظ حقوقه، مع تحميله كافة المصروفات والتعويضات'}.
مع حفظ كافة حقوق الطالب الأخرى أياً كانت.

ولأجل العلم ..
${SIGN_LAWYER}`,
  };
}

// ============================================================ بلاغ / شكوى للنيابة أو جهة
export function complaint({ id, cat = 'criminal', title, desc, to = 'السيد الأستاذ المستشار/ المحامي العام لنيابات ................', subject, facts, law, requests, more = [], basis, tags,
  p1 = 'المبلّغ', p2 = 'المبلّغ ضده' }) {
  return {
    id, cat, title, desc, basis, tags, status: 'review',
    fields: uniq([...party('p1', p1), F.lawyer, ...party('p2', p2, { id: false }), ...more, F.extra, F.docs, F.date]),
    body: `${to}
تحية طيبة وبعد،،

مقدمه لسيادتكم ${who('p1')}، ومحله المختار مكتب الأستاذ/ {{lawyer}} المحامي.          (${p1})

ضـــد

${who('p2', { id: false })}.          (${p2})

الموضوع: ${subject}

الوقائع
${facts}
{{extra}}
${law ? `\nوحيث إن ما أتاه ${p2} يشكّل ${law}.\n` : ''}
الطلبات
لذلك يلتمس ${p1} من سيادتكم:
${requests}

المستندات: {{docs}}

وتفضلوا بقبول فائق الاحترام،،
تحريراً في {{date}}
مقدمه
${p1}/ {{p1_name}}
بوكالة المحامي/ {{lawyer}}`,
  };
}

// ============================================================ مذكرة دفاع بموضوع محدد (دفوع جاهزة)
export function memo({ id, cat = 'memos', title, desc, side = 'المدعى عليه', other = 'المدعي', defenses, requests, more = [], basis, tags }) {
  return {
    id, cat, title, desc, basis, tags, status: 'review',
    fields: uniq([F.court, F.caseNo, F.session,
      { k: 'p1_name', label: `اسم ${side} (موكلنا)`, src: 'client.name' },
      { k: 'p2_name', label: `اسم ${other}`, src: 'case.opponent' },
      { k: 'facts', label: 'الوقائع باختصار', type: 'textarea' }, ...more, F.lawyer]),
    body: `{{court}}
مذكرة بدفاع
السيد/ {{p1_name}}                                   (${side})
ضـــد
السيد/ {{p2_name}}                                   (${other})
في الدعوى رقم {{case_no}}
والمحدد لنظرها جلسة {{session}}

أولاً: الوقائع
{{facts}}

ثانياً: الدفاع
${defenses}

ثالثاً: الطلبات
لما تقدم، ولما تراه عدالة المحكمة من أسباب أصوب، يلتمس ${side}:
${requests}

وكيل ${side}
المحامي/ {{lawyer}}`,
  };
}

// ============================================================ طلب لجهة (قلم كتاب، نيابة، جهة إدارية…)
export function request({ id, cat = 'court', title, desc, to, subject, text, requests, more = [], basis, tags, who: whoRole = 'مقدم الطلب', withCase = true }) {
  return {
    id, cat, title, desc, basis, tags, status: 'review',
    fields: uniq([...(withCase ? [F.court, F.caseNo] : []), ...party('p1', whoRole), F.lawyer, ...more, F.extra, F.date]),
    body: `${to}
تحية طيبة وبعد،،

مقدمه لسيادتكم ${who('p1')}، ومحله المختار مكتب الأستاذ/ {{lawyer}} المحامي.

الموضوع: ${subject}

${text}
{{extra}}

${requests ? `لذلك يلتمس ${whoRole}:\n${requests}\n` : ''}
وتفضلوا بقبول فائق الاحترام،،
تحريراً في {{date}}
مقدمه/ {{p1_name}}
بوكالة المحامي/ {{lawyer}}`,
  };
}

// ============================================================ عقد بين طرفين (بنود مرقمة)
const ORD = ['الأول', 'الثاني', 'الثالث', 'الرابع', 'الخامس', 'السادس', 'السابع', 'الثامن', 'التاسع', 'العاشر',
  'الحادي عشر', 'الثاني عشر', 'الثالث عشر', 'الرابع عشر', 'الخامس عشر', 'السادس عشر', 'السابع عشر', 'الثامن عشر'];
export function contract({ id, cat = 'contracts', title, desc, r1 = 'الطرف الأول', r2 = 'الطرف الثاني', preamble, clauses, more = [], basis, tags, court = true }) {
  const all = [...clauses,
    ...(court ? ['تختص {{court_dispute}} بنظر أي نزاع ينشأ عن تفسير أو تنفيذ هذا العقد.'] : []),
    'حُرر هذا العقد من نسختين، بيد كل طرف نسخة للعمل بموجبها عند اللزوم.'];
  return {
    id, cat, title, desc, basis, tags, status: 'review',
    fields: uniq([F.date, F.place, ...party('p1', r1), ...party('p2', r2), ...more,
      ...(court ? [{ k: 'court_dispute', label: 'المحكمة المختصة عند النزاع', placeholder: 'محاكم ...' }] : [])]),
    body: `${title}

إنه في يوم {{date}}، حُرر هذا العقد في {{place}} بين كل من:
أولاً: ${who('p1')}.          (${r1})
ثانياً: ${who('p2')}.          (${r2})

${preamble ? 'تمهيد\n' + preamble + '\nويعتبر هذا التمهيد جزءاً لا يتجزأ من العقد.\n' : ''}
وقد أقر الطرفان بأهليتهما للتعاقد والتصرف، واتفقا على ما يلي:

${all.map((c, i) => `البند ${ORD[i] || i + 1}:\n${c}`).join('\n\n')}

${r1}                                   ${r2}
الاسم: {{p1_name}}                       الاسم: {{p2_name}}
التوقيع: ..................               التوقيع: ..................

الشهود:
1- الاسم: .................... الرقم القومي: .................... التوقيع: ..........
2- الاسم: .................... الرقم القومي: .................... التوقيع: ..........`,
  };
}

// ============================================================ إقرار / تعهد / إيصال من طرف واحد
export function ack({ id, cat = 'acks', title, desc, role = 'المقر', text, more = [], basis, tags, witnesses = true }) {
  return {
    id, cat, title, desc, basis, tags, status: 'review',
    fields: uniq([...party('p1', role), ...more, F.date, F.place]),
    body: `${title}

أقر أنا/ {{p1_name}}، رقم قومي {{p1_id}}، والمقيم في {{p1_address}}، وأنا بكامل أهليتي المعتبرة قانوناً وبإرادة حرة خالية من أي عيب من عيوب الرضا، بما يلي:

${text}

وهذا إقرار مني بذلك، وأتحمل كافة المسئولية القانونية المترتبة عليه.
تحريراً في {{place}} بتاريخ {{date}}

${role}
الاسم: {{p1_name}}
التوقيع: ..................
البصمة: ..................
${witnesses ? `
الشهود:
1- الاسم: .................... الرقم القومي: .................... التوقيع: ..........
2- الاسم: .................... الرقم القومي: .................... التوقيع: ..........` : ''}`,
  };
}
