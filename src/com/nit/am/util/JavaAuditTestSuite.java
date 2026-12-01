package com.nit.am.util;

import com.matsci.service.ParameterInferenceService;
import com.matsci.util.CsvParser;
import com.matsci.util.JsonUtil;
import com.nit.am.literature.ScopusPaperFetcher;
import com.nit.am.model.AmRecord;
import com.nit.am.physics.BonthaSolidificationModel;
import com.nit.am.physics.MeltPoolPhysicsEngine;
import com.nit.am.physics.ThermalPhysicsEngine;
import com.nit.am.prediction.PropertyPredictor;

import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.List;
import java.util.Locale;

/**
 * Self-contained pure-JDK regression, invariant, edge-case, and cross-language parity test suite.
 */
public class JavaAuditTestSuite {

    private static int passed = 0;
    private static int failed = 0;

    private static void check(String name, boolean condition, String detail) {
        if (condition) {
            passed++;
        } else {
            failed++;
            System.err.println("FAIL [" + name + "]: " + detail);
        }
    }

    private static void checkApprox(String name, double actual, double expected, double relTol) {
        double denom = Math.max(1e-9, Math.abs(expected));
        boolean ok = Double.isFinite(actual) && Math.abs(actual - expected) <= denom * relTol;
        check(name, ok, String.format(Locale.ROOT, "expected=%.6g actual=%.6g", expected, actual));
    }

    public static void main(String[] args) throws Exception {
        boolean emitParity = args.length > 0 && "--emit-parity".equals(args[0]);
        if (emitParity) {
            emitParityJson();
            return;
        }

        // 1. Canonical config/ti64_constants.json alignment
        checkApprox("CONSTANTS densityKgM3", ThermalPhysicsEngine.DENSITY, 4430.0, 1e-6);
        checkApprox("CONSTANTS specificHeat", ThermalPhysicsEngine.SPECIFIC_HEAT, 670.0, 1e-6);
        checkApprox("CONSTANTS thermalConductivity", ThermalPhysicsEngine.THERMAL_CONDUCTIVITY, 21.9, 1e-6);
        checkApprox("CONSTANTS solidusK", ThermalPhysicsEngine.SOLIDUS_TEMP_K, 1877.15, 1e-6);
        checkApprox("CONSTANTS liquidusK", ThermalPhysicsEngine.MELTING_TEMP_K, 1933.15, 1e-6);
        checkApprox("CONSTANTS latentHeat", ThermalPhysicsEngine.LATENT_HEAT_FUSION, 286000.0, 1e-6);
        checkApprox("CONSTANTS Bontha rho", BonthaSolidificationModel.DENSITY, 4430.0, 1e-6);
        checkApprox("CONSTANTS Bontha cp", BonthaSolidificationModel.SPECIFIC_HEAT, 670.0, 1e-6);
        checkApprox("CONSTANTS Bontha k", BonthaSolidificationModel.THERMAL_CONDUCTIVITY, 21.9, 1e-6);
        checkApprox("CONSTANTS MeltPool rho", MeltPoolPhysicsEngine.DENSITY, 4430.0, 1e-6);
        checkApprox("CONSTANTS MeltPool cp", MeltPoolPhysicsEngine.SPECIFIC_HEAT, 670.0, 1e-6);
        checkApprox("CONSTANTS MeltPool k", MeltPoolPhysicsEngine.THERMAL_CONDUCTIVITY, 21.9, 1e-6);
        checkApprox("CONSTANTS ASTM F2924 YS", PropertyPredictor.ASTM_F2924_MIN_YS, 825.0, 1e-6);
        checkApprox("CONSTANTS ASTM F3001 O2", PropertyPredictor.ASTM_F3001_MAX_O2, 0.13, 1e-6);

        // 2. All 4 processes x 4 post-treatments invariants
        String[] procs = {"lpbf", "ded-laser", "waam", "binder-jetting"};
        String[] conds = {"As-Built", "Stress-Relieved", "Annealed", "HIP"};
        for (String proc : procs) {
            ThermalPhysicsEngine.PhysicsResult phys = ThermalPhysicsEngine.evaluateForProcess(
                proc,
                proc.equals("waam") ? 2400 : (proc.equals("ded-laser") ? 1600 : (proc.equals("binder-jetting") ? 120 : 280)),
                proc.equals("waam") ? 8 : (proc.equals("ded-laser") ? 15 : 960),
                proc.equals("waam") ? 1500 : (proc.equals("ded-laser") ? 450 : 40),
                proc.equals("waam") ? 3500 : (proc.equals("ded-laser") ? 1200 : 110),
                proc.equals("waam") ? 3000 : (proc.equals("ded-laser") ? 1500 : 80),
                proc.equals("binder-jetting") ? 1250 : 200,
                -1.0
            );
            check(proc + " physics finite",
                Double.isFinite(phys.volumetricEnergyDensity) && Double.isFinite(phys.estimatedCoolingRateKs)
                    && Double.isFinite(phys.relativeDensityPct),
                "Non-finite physics result");
            check(proc + " density bounds", phys.relativeDensityPct > 0.0 && phys.relativeDensityPct <= 100.0,
                "density=" + phys.relativeDensityPct);

            PropertyPredictor.PredictionOutput asBuilt = PropertyPredictor.predictForProcess(proc, phys.cellSpacingLambdaUm, "As-Built", 20.0);
            PropertyPredictor.PredictionOutput hip = PropertyPredictor.predictForProcess(proc, phys.cellSpacingLambdaUm, "HIP", 20.0);
            check(proc + " HIP ductility >= As-Built",
                hip.predictedElongationPct >= asBuilt.predictedElongationPct,
                "hip=" + hip.predictedElongationPct + " asBuilt=" + asBuilt.predictedElongationPct);

            for (String cond : conds) {
                PropertyPredictor.PredictionOutput pred = PropertyPredictor.predictForProcess(proc, phys.cellSpacingLambdaUm, cond, 15.0);
                check(proc + "|" + cond + " YS<=UTS",
                    Double.isFinite(pred.predictedYieldStrengthMpa) && Double.isFinite(pred.predictedUtsMpa)
                        && pred.predictedYieldStrengthMpa <= pred.predictedUtsMpa,
                    "YS=" + pred.predictedYieldStrengthMpa + " UTS=" + pred.predictedUtsMpa);
                check(proc + "|" + cond + " positive elong & HV",
                    pred.predictedElongationPct > 0 && pred.vickersHardnessHv > 0 && pred.rockwellHrc > 0,
                    "elong=" + pred.predictedElongationPct);
            }
        }

        // 3. O2 interstitial ELI vs Grade 5 check
        PropertyPredictor.PredictionOutput lowO2 = PropertyPredictor.predictForProcess("lpbf", 0.5, "HIP", 12.0, 0.11);
        PropertyPredictor.PredictionOutput highO2 = PropertyPredictor.predictForProcess("lpbf", 0.5, "HIP", 12.0, 0.16);
        PropertyPredictor.PredictionOutput overO2 = PropertyPredictor.predictForProcess("lpbf", 0.5, "HIP", 12.0, 0.22);
        check("O2=0.11 passes F3001 ELI", lowO2.passesAstmF3001 && lowO2.passesAstmF2924, lowO2.qualificationVerdict);
        check("O2=0.16 fails F3001 ELI but passes F2924 Gr5", !highO2.passesAstmF3001 && highO2.passesAstmF2924, highO2.qualificationVerdict);
        check("O2=0.22 fails both F3001 & F2924", !overO2.passesAstmF3001 && !overO2.passesAstmF2924, overO2.qualificationVerdict);

        // 4. Monotonicity & physical ordering
        ThermalPhysicsEngine.PhysicsResult lpbfLowP = ThermalPhysicsEngine.evaluateForProcess("lpbf", 180, 1000, 30, 100, 80, 200, -1);
        ThermalPhysicsEngine.PhysicsResult lpbfHighP = ThermalPhysicsEngine.evaluateForProcess("lpbf", 380, 1000, 30, 100, 80, 200, -1);
        check("P_up -> VED_up", lpbfHighP.volumetricEnergyDensity > lpbfLowP.volumetricEnergyDensity, "VED");
        MeltPoolPhysicsEngine.MeltPoolResult mpLowP = MeltPoolPhysicsEngine.calculate("coen", 180, 1000, 80, 30, 100, "lpbf");
        MeltPoolPhysicsEngine.MeltPoolResult mpHighP = MeltPoolPhysicsEngine.calculate("coen", 380, 1000, 80, 30, 100, "lpbf");
        check("P_up -> T_peak_up", mpHighP.peakTempC >= mpLowP.peakTempC, "peakTemp");
        ThermalPhysicsEngine.PhysicsResult waam = ThermalPhysicsEngine.evaluateForProcess("waam", 2400, 8, 1500, 3500, 3000, 150, -1);
        check("LPBF coolingRate > WAAM coolingRate", lpbfLowP.estimatedCoolingRateKs > waam.estimatedCoolingRateKs, "cooling");

        MeltPoolPhysicsEngine.MeltPoolResult bjMp = MeltPoolPhysicsEngine.calculate("coen", 120, 50, 100, 50, 50, "binder-jetting");
        check("Binder Jetting zero melt pool", bjMp.widthUm == 0.0 && bjMp.depthUm == 0.0 && bjMp.lengthUm == 0.0, bjMp.processMode);

        // 5. Corrupt & missing-value resilience
        ThermalPhysicsEngine.PhysicsResult badPhys = ThermalPhysicsEngine.evaluateForProcess(
            "unknown-proc", Double.NaN, -5.0, 0.0, Double.POSITIVE_INFINITY, -10.0, Double.NaN, -99.0);
        check("Corrupt inputs yield finite physics",
            Double.isFinite(badPhys.volumetricEnergyDensity) && Double.isFinite(badPhys.estimatedCoolingRateKs)
                && Double.isFinite(badPhys.relativeDensityPct),
            "badPhys");

        PropertyPredictor.PredictionOutput badPred = PropertyPredictor.predictForProcess(
            null, Double.POSITIVE_INFINITY, null, Double.NaN, Double.NaN);
        check("Corrupt inputs yield finite prediction",
            Double.isFinite(badPred.predictedYieldStrengthMpa) && Double.isFinite(badPred.predictedFatigueLimitMpa)
                && Double.isFinite(badPred.predictedElongationPct),
            "badPred");

        check("Null AmRecord F2924 false", !PropertyPredictor.checkAstmF2924(null), "null");
        AmRecord nanRec = new AmRecord();
        nanRec.yieldStrengthMpa = Double.NaN;
        nanRec.elongationPct = 15.0;
        check("NaN AmRecord F2924 false", !PropertyPredictor.checkAstmF2924(nanRec), "nan");
        ThermalPhysicsEngine.enrich(null);

        // Bessel overflow & NaN guards
        check("Bessel I0 NaN safe", Double.isNaN(BonthaSolidificationModel.besselI0(Double.NaN)), "I0 NaN");
        check("Bessel I0 large x finite", Double.isFinite(BonthaSolidificationModel.besselI0(600.0)), "I0 600");
        check("Bessel I1 large x finite", Double.isFinite(BonthaSolidificationModel.besselI1(600.0)), "I1 600");
        BonthaSolidificationModel.BonthaResult b3d = BonthaSolidificationModel.evaluate("3d-bulky", "rosenthal", "laser", 250, 1000);
        BonthaSolidificationModel.BonthaResult b2d = BonthaSolidificationModel.evaluate("2d-thin-wall", "rosenthal", "laser", 250, 1000);
        check("Bontha 3D stations=10", b3d.depthProfile.size() == 10 && Double.isFinite(b3d.pdasUm), "3D");
        check("Bontha 2D stations=10", b2d.depthProfile.size() == 10 && Double.isFinite(b2d.pdasUm), "2D");

        // CSV BOM + malformed row + Scopus nulls + ParameterInference null check
        List<String> bomRow = CsvParser.parseLine("\uFEFF42,\"Ti-6Al-4V\",Smith");
        check("CSV BOM stripped", bomRow.size() == 3 && "42".equals(bomRow.get(0)), String.valueOf(bomRow));
        boolean threwCsv = false;
        try {
            CsvParser.parseLine("\"unclosed quote,abc");
        } catch (IllegalArgumentException expected) {
            threwCsv = true;
        }
        check("CSV unclosed quote rejected", threwCsv, "expected IllegalArgumentException");

        check("Scopus null entries empty", ScopusPaperFetcher.parseEntries(null).isEmpty(), "parseEntries(null)");
        check("Scopus null toJson safe", ScopusPaperFetcher.toJson(null, "q").contains("\"count\": 0"), "toJson(null)");
        List<ScopusPaperFetcher.ScopusPaper> noDate = ScopusPaperFetcher.parseEntries(
            "{\"search-results\":{\"entry\":[{\"dc:title\":\"Test Paper\"}]}}");
        check("Scopus missing coverDate not fabricated",
            noDate.size() == 1 && "".equals(noDate.get(0).year), "year=" + (noDate.isEmpty() ? "empty" : noDate.get(0).year));

        boolean threwRecipeNull = false;
        try {
            new ParameterInferenceService().inferRecipe(null);
        } catch (IllegalArgumentException expected) {
            threwRecipeNull = true;
        }
        check("ParameterInference null rejected", threwRecipeNull, "inferRecipe(null)");

        check("Config constants file exists", Files.exists(Paths.get("config", "ti64_constants.json")), "missing config");

        System.out.printf(Locale.ROOT, "JAVA_AUDIT_SUMMARY: passed=%d failed=%d%n", passed, failed);
        if (failed > 0) {
            System.exit(1);
        }
    }

    private static void emitParityJson() {
        MeltPoolPhysicsEngine.MeltPoolResult mpLpbfOpt = MeltPoolPhysicsEngine.calculate("coen", 280, 960, 80, 40, 110, "lpbf");
        MeltPoolPhysicsEngine.MeltPoolResult mpLpbfKh = MeltPoolPhysicsEngine.calculate("coen", 380, 500, 75, 30, 80, "lpbf");
        MeltPoolPhysicsEngine.MeltPoolResult mpLpbfLof = MeltPoolPhysicsEngine.calculate("coen", 120, 1500, 80, 60, 140, "lpbf");
        MeltPoolPhysicsEngine.MeltPoolResult mpLpbfRos = MeltPoolPhysicsEngine.calculate("rosenthal", 250, 1000, 80, 30, 100, "lpbf");
        MeltPoolPhysicsEngine.MeltPoolResult mpDed = MeltPoolPhysicsEngine.calculate("coen", 1600, 15, 1500, 450, 1200, "ded-laser");
        MeltPoolPhysicsEngine.MeltPoolResult mpWaam = MeltPoolPhysicsEngine.calculate("coen", 2400, 8, 3000, 1500, 3500, "waam");
        MeltPoolPhysicsEngine.MeltPoolResult mpBj = MeltPoolPhysicsEngine.calculate("coen", 120, 50, 100, 50, 50, "binder-jetting");
        BonthaSolidificationModel.BonthaResult bontha3d = BonthaSolidificationModel.evaluate("3d-bulky", "rosenthal", "laser", 250, 1000);
        BonthaSolidificationModel.BonthaResult bontha2d = BonthaSolidificationModel.evaluate("2d-thin-wall", "rosenthal", "laser", 250, 1000);

        StringBuilder sb = new StringBuilder();
        sb.append("{");
        sb.append("\"mp_lpbf_opt\":").append(mpLpbfOpt.json).append(",");
        sb.append("\"mp_lpbf_kh\":").append(mpLpbfKh.json).append(",");
        sb.append("\"mp_lpbf_lof\":").append(mpLpbfLof.json).append(",");
        sb.append("\"mp_lpbf_ros\":").append(mpLpbfRos.json).append(",");
        sb.append("\"mp_ded\":").append(mpDed.json).append(",");
        sb.append("\"mp_waam\":").append(mpWaam.json).append(",");
        sb.append("\"mp_bj\":").append(mpBj.json).append(",");
        sb.append("\"bontha_3d\":").append(bontha3d.json).append(",");
        sb.append("\"bontha_2d\":").append(bontha2d.json).append(",");
        sb.append("\"constants_density\":").append(JsonUtil.toJson(ThermalPhysicsEngine.DENSITY));
        sb.append("}");
        System.out.println(sb);
    }
}
