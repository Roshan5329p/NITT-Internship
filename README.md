# NIT Titanium Additive Manufacturing Platform (Ti-6Al-4V)

**National Institute of Technology, Tiruchirappalli (NITT)** — *Department of Metallurgical and Materials Engineering*  
Version `2.5.0` · **Ti-6Al-4V Grade 5 (UNS R56400)** & **Grade 23 ELI (UNS R56401)**

Physics-informed analytical, machine learning, 3D CAD, and ASTM F2924/F3001 qualification platform spanning **LPBF**, **L-DED**, **WAAM**, and **Binder Jetting** across **As-Built**, **Stress-Relieved**, **Annealed**, **HIP**, and **Solution-Aged** thermal routes.

---

## System Architecture

```mermaid
flowchart LR
  UI["Dashboard UI (Lazy Tabs + WebGL Twin + 25-Row Lit Table)"] --> API["Vercel Serverless API (/api/*)"]
  UI --> Solvers["Shared TS/esbuild Solvers (config/ti64_constants.json)"]
  API --> Physics["Thermal & Metallurgy Engines (Rosenthal, Coen, Bontha, PINN)"]
  API --> ML["6-Model Calibrated Ensemble + 6x6 OOD Detector"]
  API --> DB["Supabase PostgreSQL (Live Papers + Stats)"]
  Java["JDK 21+ Offline Engine (ThermalPhysicsEngine, PropertyPredictor)"] --> Solvers
```

---

## Local Setup, Build & Verification

1. **Install dependencies & configure environment:**
   ```bash
   npm ci
   cp .env.example .env   # Populate SCOPUS_API_KEY, SUPABASE_URL, SUPABASE_ANON_KEY
   ```
2. **Build minified assets & stage `./public` (content-hashed `/assets/*`):**
   ```bash
   npm run build
   node scripts/stage_vercel_public.mjs
   ```
3. **Run TypeScript, Vitest unit/invariant, LOPO-CV, and API suites:**
   ```bash
   npx tsc --noEmit --noUnusedLocals --noUnusedParameters
   npx vitest run
   node scripts/verify_per_paper_accuracy.mjs
   node scripts/test_api_suite.cjs
   ```
4. **Run headless Chromium E2E smoke tests:**
   ```bash
   npx playwright install chromium
   npx playwright test
   ```

---

## Verified LOPO-CV & Empirical Coverage Metrics

Measured via `node scripts/verify_per_paper_accuracy.mjs` (strict Leave-One-Paper-Out Cross-Validation; sparse **WAAM** `N=1` and **Binder Jetting** `N=0` mechanical cohorts run in honest **Physics-Prior Mode** with widened intervals):

| Process | Property | Cohort (`N`) | LOPO Accuracy | MAE | $R^2$ | Empirical 95% PI Coverage |
|---|---|:---:|:---:|:---:|:---:|:---:|
| **LPBF** | Vickers Hardness (HV) | 24 | **98.49%** | 5.53 HV | 0.846 | 91.7% |
| **LPBF** | Yield Strength (YS) | 24 | **97.87%** | 20.56 MPa | 0.822 | 95.8% |
| **LPBF** | Ultimate Tensile (UTS) | 24 | **97.73%** | 25.01 MPa | 0.845 | 91.7% |
| **LPBF** | Elongation (%) | 24 | **94.42%** | 0.57 pp | 0.897 | 95.8% |
| **L-DED** | Vickers Hardness (HV) | 10 | **98.14%** | 6.43 HV | 0.649 | 90.0% |
| **L-DED** | Yield Strength (YS) | 10 | **97.53%** | 23.04 MPa | 0.344 | 90.0% |
| **L-DED** | Ultimate Tensile (UTS) | 10 | **96.58%** | 37.02 MPa | 0.068 | 90.0% |
| **L-DED** | Elongation (%) | 10 | **89.97%** | 1.01 pp | 0.334 | 90.0% |

---

## Physics Model-to-DOI Verification

| Physics / Metallurgy Module | Governing Formulation | Primary Literature Reference (DOI) |
|---|---|---|
| **Analytical Melt Pool** | 3D Rosenthal moving point-source conduction | Rosenthal (1946), *Trans. ASME* 68 (`10.1115/1.4018624`) |
| **Hybrid Conduction / Keyhole** | Eagar-Tsai width + Fabbro recoil aspect ratio $d/W$ | Coen et al. (2022), *JMPT* 304 (`10.1016/j.jmatprotec.2022.117547`) |
| **Keyhole Enthalpy Threshold** | Normalized enthalpy $\Delta H / h_s$ criterion | King et al. (2014), *JMPT* 214 (`10.1016/j.jmatprotec.2014.06.005`) |
| **Solidification Microstructure** | Dimensionless $G$ vs. $R$ & Hunt CET grain morphology | Bontha et al. (2006/2009), *Mater. Sci. Eng. A* (`10.1016/j.msea.2008.10.008`) |
| **Hall-Petch & Post-Processing** | $\sigma_y = \sigma_0(\text{O}_2) + k_{HP}\lambda_\alpha^{-1/2}$ across As-Built / HIP | Cao et al. (2021), *Light: Adv. Manuf.* 2 (`10.37188/lam.2021.020`) |
| **ASTM Qualification Guardrails** | Grade 5 ($\le 0.20\%\text{ O}$, YS $\ge 825\text{ MPa}$) / ELI ($\le 0.13\%\text{ O}$) | ASTM F2924-21 / ASTM F3001-20 |
