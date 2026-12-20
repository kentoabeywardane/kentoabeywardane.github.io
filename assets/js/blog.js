/* Blogpost UI controller: MolGenBench table,
 * TOC scroll-spy, smooth math accordions, and BibTeX copy.
 */
(function () {
  'use strict';

  window.addEventListener('DOMContentLoaded', () => {
    initMolGenBench();
    initTOC();
    initAccordions();
    initBibtexCopy();
    initMobileTOC();
  });

  /* 2. Interactive MolGenBench Table (exact Table 1 values from sn-article.tex) */
  function initMolGenBench() {
    const wrap = document.getElementById('mgb-table-wrap');
    if (!wrap) return;

    const DATA = {
      ligand: {
        subtitle: 'Conditioned solely on the bound reference ligand (no pocket coordinates).',
        models: [
          { name: 'ShEPhERD-2', info: 'Sh+E+Ph', isOurs: true },
          { name: 'FLOWR.ROOT', info: 'Ph' },
          { name: 'PhoreGen',   info: 'Sh+Ph' },
          { name: 'OMTRA',      info: 'Ph' },
          { name: 'CondSemla',  info: 'Ph' }
        ],
        rows: [
          { metric: 'Conf. Validity ↑', vals: [0.831, 0.712, 0.290, 0.727, 0.785], best: [0], sec: [4], fmt: 3, max: 1 },
          { metric: 'Diversity ↑',      vals: [0.828, 0.826, 0.800, 0.572, 0.854], best: [4], sec: [0, 1], fmt: 3, max: 1 },
          { metric: 'SA ↑',             vals: [0.647, 0.666, 0.719, 0.730, 0.825], best: [4], sec: [3], fmt: 3, max: 1 },
          { metric: 'QED ↑',            vals: [0.565, 0.462, 0.430, 0.509, 0.601], best: [4], sec: [0], fmt: 3, max: 1 },
          { metric: 'PB Valid ↑',       vals: [0.603, 0.062, 0.046, 0.572, 0.323], best: [0], sec: [3], fmt: 3, max: 1, sep: true },
          { metric: 'PB Energy Ratio ↑',vals: [0.871, 0.814, 0.504, 0.776, 0.836], best: [0], sec: [4], fmt: 3, max: 1 },
          { metric: 'Int. Score > p50 ↑', vals: [0.321, 0.145, 0.192, 0.398, 0.099], best: [3], sec: [0], fmt: 3, max: 0.6 },
          { metric: 'Vina < p50 ↑',     vals: [0.317, 0.162, 0.201, 0.260, 0.123], best: [0], sec: [3], fmt: 3, max: 0.5 },
          { metric: 'Mean Vina ↓',      vals: [-8.59, -7.57, -7.95, -8.30, -7.54], best: [0], sec: [3], fmt: 2, min: -10, max: -6, inv: true },
          { metric: 'Min Vina ↓',       vals: [-12.06, -11.10, -11.26, -10.89, -10.23], best: [0], sec: [1, 2], fmt: 2, min: -13.5, max: -9, inv: true },
          { metric: 'Ref. Tanimoto ↓',  vals: [0.199, 0.174, 0.132, 0.451, 0.110], best: [4], sec: [2], fmt: 3, max: 0.5, inv: true, sep: true },
          { metric: 'Int. Diversity ↑', vals: [0.756, 0.739, 0.662, 0.417, 0.808], best: [4], sec: [0, 1], fmt: 3, max: 1 }
        ]
      },
      pocket: {
        subtitle: 'ShEPhERD-2 uses only ligand-derived profiles and prioritized ProLIF pharmacophores (no pocket coordinates).',
        models: [
          { name: 'ShEPhERD-2', info: 'Sh+E+IPh', isOurs: true },
          { name: 'FLOWR.ROOT', info: 'IA+Po' },
          { name: 'PhoreGen',   info: 'Sh+IPh' },
          { name: 'OMTRA',      info: 'Ph+Po' },
          { name: 'DiffDec',    info: 'Sc+Po' },
          { name: 'DiffSBDD',   info: 'Sc+Po' }
        ],
        rows: [
          { metric: 'Conf. Validity ↑', vals: [0.836, 0.835, 0.352, 0.729, 0.485, 0.659], best: [0, 1], sec: [3], fmt: 3, max: 1 },
          { metric: 'Diversity ↑',      vals: [0.813, 0.782, 0.809, 0.662, 0.567, 0.696], best: [0, 2], sec: [1], fmt: 3, max: 1 },
          { metric: 'SA ↑',             vals: [0.654, 0.695, 0.696, 0.734, 0.741, 0.701], best: [3, 4], sec: [1, 2, 5], fmt: 3, max: 1 },
          { metric: 'QED ↑',            vals: [0.553, 0.465, 0.481, 0.453, 0.605, 0.559], best: [4], sec: [0, 5], fmt: 3, max: 1 },
          { metric: 'PB Valid ↑',       vals: [0.639, 0.777, 0.290, 0.661, 0.466, 0.559], best: [1], sec: [0, 3], fmt: 3, max: 1, sep: true },
          { metric: 'PB Energy Ratio ↑',vals: [0.879, 0.885, 0.532, 0.819, 0.547, 0.700], best: [0, 1], sec: [3], fmt: 3, max: 1 },
          { metric: 'Int. Score > p50 ↑', vals: [0.393, 0.525, 0.368, 0.457, 0.374, 0.331], best: [1], sec: [3], fmt: 3, max: 0.6 },
          { metric: 'Vina < p50 ↑',     vals: [0.320, 0.425, 0.263, 0.268, 0.190, 0.171], best: [1], sec: [0], fmt: 3, max: 0.5 },
          { metric: 'Mean Vina ↓',      vals: [-8.61, -9.11, -8.33, -8.35, -7.91, -7.76], best: [1], sec: [0], fmt: 2, min: -10, max: -6, inv: true },
          { metric: 'Min Vina ↓',       vals: [-12.08, -12.83, -11.70, -11.55, -10.66, -11.22], best: [1], sec: [0, 2], fmt: 2, min: -13.5, max: -9, inv: true },
          { metric: 'Ref. Tanimoto ↓',  vals: [0.222, 0.184, 0.130, 0.420, 0.329, 0.231], best: [2], sec: [1], fmt: 3, max: 0.5, inv: true, sep: true },
          { metric: 'Int. Diversity ↑', vals: [0.714, 0.647, 0.676, 0.506, 0.427, 0.620], best: [0], sec: [2], fmt: 3, max: 1 }
        ]
      }
    };

    let mode = 'ligand';

    function render() {
      const d = DATA[mode];
      const rowsHtml = d.rows.map((r) => {
        const cells = r.vals.map((v, i) => {
          const isBest = r.best.includes(i);
          const isSec = r.sec.includes(i);
          const isOurs = d.models[i].isOurs;
          const numStr = v.toFixed(r.fmt);
          const cls = [
            'mgb-cell',
            isOurs ? 'is-ours' : '',
            isBest ? 'is-best' : '',
            isSec ? 'is-sec' : ''
          ].filter(Boolean).join(' ');

          return `<td class="${cls}">${
            isBest ? `<b>${numStr}</b>` : isSec ? `<u>${numStr}</u>` : numStr
          }</td>`;
        }).join('');
        return `<tr class="${r.sep ? 'has-sep' : ''}"><th>${r.metric}</th>${cells}</tr>`;
      }).join('');

      wrap.innerHTML = `
        <div class="mgb-head">
          <div class="seg-group" role="tablist" aria-label="Benchmark Setting">
            <button type="button" class="seg-btn${mode === 'ligand' ? ' is-on' : ''}" data-m="ligand">Ligand-Based Setting</button>
            <button type="button" class="seg-btn${mode === 'pocket' ? ' is-on' : ''}" data-m="pocket">Pocket-Based Setting</button>
          </div>
          <span class="mgb-sub">${d.subtitle}</span>
        </div>
        <div class="mgb-scroll">
          <table class="mgb-table">
            <thead>
              <tr>
                <th>Metric</th>
                ${d.models.map((m) => `<th class="${m.isOurs ? 'is-ours' : ''}">
                  <span class="m-name">${m.name}</span>
                  <span class="m-info">${m.info}</span>
                </th>`).join('')}
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
        <p class="mgb-legend">
          <b>Bold</b>: statistically best rank; <u>Underlined</u>: second-best rank (10,000 cluster-bootstrap resamples, step-down max-<i>t</i>, α = 0.05).
          Conditioning tags: Sh (shape), E (electrostatics), Ph (pharmacophores), IPh (ProLIF interacting pharmacophores), IA (interacting atoms), Sc (scaffold), Po (pocket).
        </p>
      `;

      wrap.querySelectorAll('.seg-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          mode = btn.dataset.m;
          render();
        });
      });
    }
    render();
  }

  /* 3. Desktop Left TOC Scroll-Spy */
  function initTOC() {
    const links = [...document.querySelectorAll('.toc-nav a')];
    if (!links.length) return;
    const targets = links
      .map((a) => document.querySelector(a.getAttribute('href')))
      .filter(Boolean);

    function onScroll() {
      const y = window.scrollY + 130;
      let activeIdx = 0;
      for (let i = 0; i < targets.length; i++) {
        if (targets[i].offsetTop <= y) activeIdx = i;
      }
      links.forEach((a, i) => a.classList.toggle('is-active', i === activeIdx));
    }
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  /* 4. Smooth Animated Expandable Math Details */
  function initAccordions() {
    const all = [...document.querySelectorAll('details.math-box')];
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    for (const d of all) {
      const body = d.querySelector('.math-body');
      if (!body) continue;
      let anim = null;
      d.querySelector('summary').addEventListener('click', (e) => {
        if (reduce) return;
        e.preventDefault();
        const opening = !d.open || d.dataset.closing === '1';
        const from = d.open ? body.getBoundingClientRect().height : 0;
        if (anim) anim.cancel();
        d.dataset.closing = opening ? '' : '1';
        if (opening) d.open = true;
        anim = body.animate(
          [{ height: from + 'px' }, { height: (opening ? body.scrollHeight : 0) + 'px' }],
          { duration: opening ? 320 : 240, easing: 'cubic-bezier(.25,.7,.2,1)' }
        );
        anim.onfinish = () => {
          anim = null;
          if (!opening) { d.open = false; d.dataset.closing = ''; }
        };
      });
    }
  }

  /* 5. Copy BibTeX Button */
  function initBibtexCopy() {
    const btn = document.getElementById('copy-bib');
    const pre = document.getElementById('bib-code');
    if (!btn || !pre) return;
    btn.addEventListener('click', () => {
      const txt = pre.innerText;
      const done = () => {
        btn.textContent = 'Copied!';
        btn.classList.add('is-copied');
        setTimeout(() => { btn.textContent = 'Copy BibTeX'; btn.classList.remove('is-copied'); }, 1800);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(done, done);
      } else {
        done();
      }
    });
  }

  /* 7. Mobile TOC toggle */
  function initMobileTOC() {
    const sel = document.getElementById('mobile-toc-select');
    if (!sel) return;
    sel.addEventListener('change', () => {
      if (!sel.value) return;
      const el = document.querySelector(sel.value);
      if (el) el.scrollIntoView({ behavior: 'smooth' });
      sel.selectedIndex = 0;
    });
  }
}());
