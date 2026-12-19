"""Rebuild the modality-hopping entries (hop_8j3s, hop_7wmc) of website/data/cases-data.js.

For each target this emits, in exactly the encoding cases-data.js uses:
  * a hydrogen-free ligand (x1 elem/pos/bonds, re-indexed) -- the hopping panes have no
    hydrogen toggle, and the 7WMC ligand carried 16 spurious H from an AddHs() on a PDB
    whose bond orders were never perceived (O-H on backbone carbonyls).
  * the hotspot interaction profile taken verbatim from the paper's conditioning pickle
    (input_data/modality_hopping/*/..._peptide_interaction_profile.pkl): surface -> x3,
    pharmacophores -> x4s (no direction) / x4a (directional). No ESP: modality hopping
    generated with inpaint_x3_x=False, so the ESP channel was never conditioned on.
  * hotspotAtoms, the teal highlight, as the heavy atoms of the residues that carry the
    pickle's pharmacophores:
        8J3S  Ile2-Trp7   (donor/acceptor/hydrophobe on Ile2, acceptors on Thr3/Gly4/His5,
                           aromatic+hydrophobe on Tyr6 and Trp7)
        7WMC  Arg4, Gly5, 2IQ6 (donor on Arg4 NE, acceptors on Gly5 O and 2IQ6 O,
                           hydrophobe on 2IQ6 CH/CT) -- also the three residues nearest
                           NNMT Tyr86 / Val143 / Thr163.

Needs numpy only. Run where input_data and a copy of cases-data.js live, e.g. on molgpu05:
    /home/kento/software/miniforge3/envs/shepherd2-dev/bin/python -I make_hopping_hotspots.py

Encoding notes for data/cases-data.js (there is no other generator checked in):
  * ligand coordinates are PDB coordinates minus the peptide HEAVY-atom centroid,
    quantized as int16 * posScale (512).  No rotation is applied.
  * InteractionProfile pickles are centered on the ALL-atom centroid, so a
    (com_all - com_heavy) shift puts them in the website frame.
  * x4 `col` indexes the file's own `colors[]` palette, not shepherd_score P_TYPES: see WEBCOL.
"""
import json, base64, array, pickle
import numpy as np

POS_SCALE = 512.0
PH_RAD = 25          # /50 -> 0.5 A sphere radius, as every other entry uses
PH_LEN = 40          # /20 -> 2.0 A arrow length, as every other entry uses
# cases-data.js colors[] index per shepherd_score P_TYPES index
# P_TYPES = Acceptor, Donor, Aromatic, Hydrophobe, Halogen, Cation, Anion, ZnBinder, Dummy
WEBCOL = {0: 3, 1: 2, 2: 1, 3: 0, 4: 4, 5: 5}

ROOT = '/home/kento/tmp/web_hotspot'
CASES = f'{ROOT}/cases-data.js'
TARGETS = {
    'hop_8j3s': dict(
        pdb=f'{ROOT}/input/modality_hopping/hcmv/hcmv_8j3s_peptide.pdb',
        pkl=f'{ROOT}/input/modality_hopping/hcmv/hcmv_peptide_interaction_profile.pkl',
        hotspot_resi={2, 3, 4, 5, 6, 7},
    ),
    'hop_7wmc': dict(
        pdb=f'{ROOT}/input/modality_hopping/nnmt/7wmc_nnmt_peptide.pdb',
        pkl=f'{ROOT}/input/modality_hopping/nnmt/nnmt_peptide_interaction_profile.pkl',
        hotspot_resi={4, 5, 6},
    ),
}


def b64(values, typecode):
    return base64.b64encode(array.array(typecode, values).tobytes()).decode()


def unb64(s, typecode):
    a = array.array(typecode)
    a.frombytes(base64.b64decode(s))
    return a


def read_pdb(path):
    out = []
    for ln in open(path):
        if ln.startswith(('ATOM', 'HETATM')):
            out.append(dict(
                name=ln[12:16].strip(), res=ln[17:20].strip(), resi=int(ln[22:26]),
                el=(ln[76:78].strip() or ln[12:16].strip()[0]),
                xyz=np.array([float(ln[30:38]), float(ln[38:46]), float(ln[46:54])])))
    return out


cases_raw = open(CASES).read()
cases = json.loads(cases_raw[cases_raw.index('{'):].rstrip().rstrip(';'))
ELEMENTS = cases['elements']
assert cases['posScale'] == POS_SCALE

patch = {}
for key, cfg in TARGETS.items():
    print('=====', key)
    atoms = read_pdb(cfg['pdb'])
    X = np.array([a['xyz'] for a in atoms])
    com_all = X.mean(0)
    com_heavy = np.array([a['xyz'] for a in atoms if a['el'] != 'H']).mean(0)
    shift = com_all - com_heavy          # pickle frame -> website frame

    lig = cases['complexes'][key]['ligand']
    n_old = unb64(lig['x1']['counts'], 'H')[0]
    elem_old = list(unb64(lig['x1']['elem'], 'B'))[:n_old]
    pos_old = list(unb64(lig['x1']['pos'], 'h'))[:n_old * 3]
    bonds_old = list(unb64(lig['x1']['bonds'], 'H'))

    # --- drop hydrogens, re-index -------------------------------------
    h_idx = ELEMENTS.index('H')
    keep = [i for i in range(n_old) if elem_old[i] != h_idx]
    remap = {old: new for new, old in enumerate(keep)}
    elem_new = [elem_old[i] for i in keep]
    pos_new = [pos_old[i * 3 + k] for i in keep for k in range(3)]
    bonds_new = []
    for b in range(len(bonds_old) // 2):
        i, j = bonds_old[b * 2], bonds_old[b * 2 + 1]
        if i in remap and j in remap:
            bonds_new += [remap[i], remap[j]]
    print(f'  atoms {n_old} -> {len(keep)}   bonds {len(bonds_old)//2} -> {len(bonds_new)//2}')

    # the surviving atoms are the PDB heavy atoms, in file order
    heavy_pdb = [i for i, a in enumerate(atoms) if a['el'] != 'H']
    assert len(heavy_pdb) == len(keep), (len(heavy_pdb), len(keep))
    for new, old_pdb in enumerate(heavy_pdb):
        assert ELEMENTS[elem_new[new]] == atoms[old_pdb]['el']
    dev = np.abs(np.array(pos_new).reshape(-1, 3) / POS_SCALE + com_heavy
                 - np.array([atoms[i]['xyz'] for i in heavy_pdb])).max()
    print(f'  heavy-atom coord check vs PDB: max dev {dev:.4f} A')
    assert dev < 0.01

    hot = [new for new, old_pdb in enumerate(heavy_pdb)
           if atoms[old_pdb]['resi'] in cfg['hotspot_resi']]
    print(f'  hotspotAtoms {len(hot)} of {len(keep)}  residues '
          f'{sorted({(atoms[heavy_pdb[i]]["res"], atoms[heavy_pdb[i]]["resi"]) for i in hot}, key=lambda r: r[1])}')

    # --- hotspot interaction profile from the paper pickle ------------
    (ptypes, ppos, pdirs), surf, _esp = pickle.load(open(cfg['pkl'], 'rb'))
    surf_w = surf + shift
    ppos_w = ppos + shift
    sph = [i for i in range(len(ptypes)) if np.linalg.norm(pdirs[i]) <= 1e-6]
    arr = [i for i in range(len(ptypes)) if np.linalg.norm(pdirs[i]) > 1e-6]
    print(f'  profile: {surf.shape[0]} surface points, {len(sph)} spheres, {len(arr)} arrows')

    patch[key] = {
        'x1': {
            'counts': b64([len(keep)], 'H'),
            'elem': b64(elem_new, 'B'),
            'pos': b64(pos_new, 'h'),
            'bonds': b64(bonds_new, 'H'),
        },
        'x3': {'n': int(surf.shape[0]),
               'pos': b64([int(round(v)) for v in (surf_w * POS_SCALE).reshape(-1)], 'h')},
        'x4s': {
            'counts': b64([len(sph)], 'H'),
            'col': b64([WEBCOL[int(ptypes[i])] for i in sph], 'B'),
            'rad': b64([PH_RAD] * len(sph), 'B'),
            'pos': b64([int(round(v)) for v in (ppos_w[sph] * POS_SCALE).reshape(-1)], 'h'),
        },
        'x4a': {
            'counts': b64([len(arr)], 'H'),
            'col': b64([WEBCOL[int(ptypes[i])] for i in arr], 'B'),
            'len': b64([PH_LEN] * len(arr), 'B'),
            'pos': b64([int(round(v)) for v in (ppos_w[arr] * POS_SCALE).reshape(-1)], 'h'),
            'dir': b64([int(round(v)) for v in (pdirs[arr] * 127).reshape(-1)], 'b'),
        },
        'hotspotAtoms': hot,
    }

json.dump(patch, open(f'{ROOT}/hopping_patch.json', 'w'))
print('wrote hopping_patch.json')
