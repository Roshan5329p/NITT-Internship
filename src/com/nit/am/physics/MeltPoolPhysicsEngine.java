package com.nit.am.physics;

import java.util.Locale;

/**
 * Pure Java Melt Pool Physics & 3D Analytical Thermal Field Engine.
 * Calibrated against literature benchmarks and reference datasets:
 * 1. KU Leuven Hybrid Melt Pool Model (Coen, Goossens, Van Hooreweder, 2022, JMPT 304, 117547)
 *    - Eagar-Tsai 3D conduction width combined with Fabbro recoil keyhole aspect ratio R = d/w.
 * 2. Rosenthal (1946) Moving Point Source 3D Analytical Thermal Field.
 *
 * Runs natively on pure JDK 21+ with zero third-party dependencies.
 */
public class MeltPoolPhysicsEngine {

    // Thermophysical properties of Ti-6Al-4V synced with config/ti64_constants.json via ThermalPhysicsEngine
    public static final double DENSITY = ThermalPhysicsEngine.DENSITY;                     // 4430.0 kg/m^3
    public static final double SPECIFIC_HEAT = ThermalPhysicsEngine.SPECIFIC_HEAT;         // 670.0 J/(kg*K)
    public static final double THERMAL_CONDUCTIVITY = ThermalPhysicsEngine.THERMAL_CONDUCTIVITY; // 21.9 W/(m*K)
    public static final double LIQUIDUS_TEMP_C = ThermalPhysicsEngine.MELTING_TEMP_K - 273.15;   // 1660.0 °C
    public static final double SOLIDUS_TEMP_C = ThermalPhysicsEngine.SOLIDUS_TEMP_K - 273.15;    // 1604.0 °C
    public static final double BETA_TRANSUS_C = 995.0;                                           // °C
    public static final double BOILING_TEMP_C = ThermalPhysicsEngine.BOILING_TEMP_K - 273.15;    // 3287.0 °C
    public static final double AMBIENT_TEMP_C = ThermalPhysicsEngine.ROOM_TEMP_K - 273.15;       // 25.0 °C
    public static final double DEFAULT_ABSORPTIVITY = ThermalPhysicsEngine.DEFAULT_ABSORPTIVITY; // 0.42
    public static final double LATENT_HEAT_FUSION = ThermalPhysicsEngine.LATENT_HEAT_FUSION;     // 286000.0 J/kg
    private static final double RHO_CP = DENSITY * SPECIFIC_HEAT;
    private static final double RHO_LF = DENSITY * LATENT_HEAT_FUSION;
    private static final double D_DIFF = THERMAL_CONDUCTIVITY / RHO_CP;
    private static final double TWO_POW_075 = Math.pow(2.0, 0.75);

    private static double round1(double v) {
        return Math.round(v * 10.0) / 10.0;
    }

    private static double round2(double v) {
        return Math.round(v * 100.0) / 100.0;
    }

    public static class MeltPoolResult {
        public String model;                   // "coen" or "rosenthal"
        public double powerW;
        public double speedMms;
        public double spotDiameterUm;
        public double layerThicknessUm;
        public double hatchSpacingUm;
        public double lengthUm;
        public double widthUm;
        public double depthUm;
        public double aspectRatio;              // d / w
        public String processMode;             // "Conduction Mode" or "Keyhole Mode"
        public double peakTempC;
        public double growthRateCms;           // Solidification velocity at trailing edge (cm/s)
        public double depthToLayerRatio;        // depth / layerThickness
        public String json;
    }

    /**
     * Calculates melt pool geometry and thermal properties based on Coen et al. (2022) or Rosenthal (1946).
     */
    public static MeltPoolResult calculate(String modelType, double powerW, double speedMms,
                                           double spotUm, double layerUm, double hatchUm) {
        String inferredProc = (speedMms < 100.0 && spotUm >= 400.0)
                ? ((spotUm >= 2200.0 || powerW >= 2400.0) ? "waam" : "ded-laser")
                : "lpbf";
        return calculate(modelType, powerW, speedMms, spotUm, layerUm, hatchUm, inferredProc);
    }

    /**
     * Process-aware melt pool calculation supporting LPBF (Coen 2022 + Rosenthal), L-DED, and WAAM.
     */
    public static MeltPoolResult calculate(String modelType, double powerW, double speedMms,
                                           double spotUm, double layerUm, double hatchUm, String process) {
        MeltPoolResult res = new MeltPoolResult();
        String proc = ThermalPhysicsEngine.normalizeProcess(process);
        boolean isWaam = proc.equals("waam");
        boolean isDed = proc.equals("ded-laser");
        boolean isBj = proc.equals("binder-jetting");

        res.model = (modelType != null && modelType.equalsIgnoreCase("rosenthal")) ? "rosenthal" : "coen";
        res.powerW = (Double.isFinite(powerW) && powerW > 0) ? Math.min(50000.0, Math.max(10.0, powerW)) : (isWaam ? 2400.0 : (isDed ? 1600.0 : (isBj ? 120.0 : 200.0)));
        res.speedMms = (Double.isFinite(speedMms) && speedMms > 0) ? Math.min(20000.0, Math.max(0.1, speedMms)) : (isWaam ? 8.0 : (isDed ? 15.0 : (isBj ? 50.0 : 950.0)));
        res.spotDiameterUm = (Double.isFinite(spotUm) && spotUm > 0) ? Math.min(20000.0, Math.max(10.0, spotUm)) : (isWaam ? 3000.0 : (isDed ? 1500.0 : 80.0));
        res.layerThicknessUm = (Double.isFinite(layerUm) && layerUm > 0) ? Math.min(10000.0, Math.max(5.0, layerUm)) : (isWaam ? 1500.0 : (isDed ? 450.0 : (isBj ? 50.0 : 40.0)));
        res.hatchSpacingUm = (Double.isFinite(hatchUm) && hatchUm > 0) ? Math.min(20000.0, Math.max(10.0, hatchUm)) : (isWaam ? 3500.0 : (isDed ? 1200.0 : (isBj ? 50.0 : 80.0)));

        if (isBj) {
            res.widthUm = 0.0;
            res.depthUm = 0.0;
            res.lengthUm = 0.0;
            res.aspectRatio = 0.0;
            res.processMode = "Solid-State Sintering (No Melt Pool)";
            res.peakTempC = 1250.0;
            res.growthRateCms = 0.0;
            res.depthToLayerRatio = 0.0;
            res.json = String.format(Locale.ROOT,
                    "{\"model\":\"%s\",\"process\":\"%s\",\"power_w\":%.1f,\"speed_mms\":%.1f,\"spot_um\":%.1f,\"layer_um\":%.1f,\"hatch_um\":%.1f," +
                    "\"length_um\":0,\"width_um\":0,\"depth_um\":0,\"aspect_ratio\":0.00,\"mode\":\"%s\"," +
                    "\"peak_temp_c\":%.0f,\"growth_rate_cms\":0.00,\"depth_layer_ratio\":0.0}",
                    res.model, proc, res.powerW, res.speedMms, res.spotDiameterUm, res.layerThicknessUm, res.hatchSpacingUm,
                    res.processMode, res.peakTempC);
            return res;
        }

        double vMs = res.speedMms / 1000.0;
        double eta = isWaam ? 0.78 : (isDed ? 0.38 : DEFAULT_ABSORPTIVITY);
        double effectivePower = res.powerW * eta;
        double hiJmm = res.powerW / res.speedMms;
        double deltaTm = Math.max(50.0, LIQUIDUS_TEMP_C - AMBIENT_TEMP_C);
        double deltaTv = Math.max(50.0, BOILING_TEMP_C - AMBIENT_TEMP_C);

        if (isWaam || isDed) {
            double spotRadiusM = (res.spotDiameterUm / 2.0) * 1e-6;
            double areaM2 = Math.PI * spotRadiusM * spotRadiusM;
            double intensityWm2 = effectivePower / Math.max(1e-10, areaM2);
            double wEst = Math.sqrt((8.0 * effectivePower) / (Math.PI * Math.E * DENSITY * SPECIFIC_HEAT * deltaTm * Math.max(0.002, vMs)));
            res.widthUm = Math.round(Math.max(res.spotDiameterUm * 0.85, wEst * 1e6 * 0.75 + res.spotDiameterUm * 0.40));

            double dDiff = THERMAL_CONDUCTIVITY / (DENSITY * SPECIFIC_HEAT);
            double pe = Math.max(0.05, (vMs * spotRadiusM) / dDiff);
            double yRecoil = effectivePower / (2.0 * spotRadiusM * THERMAL_CONDUCTIVITY * deltaTv);
            double bFabbro = 0.1488 * Math.pow(pe, -0.79);
            double rKeyhole = Math.min(3.5, Math.max(0.2, yRecoil * bFabbro));

            double conductionAspect = (isWaam ? 0.26 : 0.28)
                    + Math.min(0.24, hiJmm * (isWaam ? 0.00045 : 0.0012));
            double intensityWcm2 = intensityWm2 / 1.0e4;
            double r_aspect = (intensityWcm2 > 1.5e5)
                    ? conductionAspect * (1.0 - Math.min(1.0, (intensityWcm2 - 1.5e5) / 2.5e5)) + rKeyhole * Math.min(1.0, (intensityWcm2 - 1.5e5) / 2.5e5)
                    : conductionAspect;
            r_aspect = Math.max(0.20, Math.min(3.50, r_aspect));
            if (res.model.equals("rosenthal")) {
                r_aspect = Math.min(0.60, r_aspect * 0.95 + 0.05);
            }
            res.depthUm = Math.round(res.widthUm * r_aspect);
            res.lengthUm = Math.round(res.widthUm * (1.35 + 0.015 * Math.min(40.0, res.speedMms)));
            res.aspectRatio = round2(r_aspect);
        } else if (res.model.equals("coen")) {
            // 1. KU Leuven Semi-Analytical Hybrid Model (Coen et al. 2022 JMPT 304: 117547)
            double o_rad = (res.spotDiameterUm / 2.0) * 1e-6;
            double pe = (vMs * o_rad) / D_DIFF;
            double hs = RHO_CP * deltaTm + RHO_LF;
            double normH = (TWO_POW_075 * eta * res.powerW) / (hs * Math.sqrt(Math.PI * D_DIFF * vMs * o_rad * o_rad * o_rad));
            double dimW = 0.6536 * Math.pow(Math.max(0.1, normH), 0.42) * Math.pow(Math.max(0.01, pe), -0.18);
            res.widthUm = Math.round(Math.max(res.spotDiameterUm * 0.4, 2.0 * o_rad * dimW * 1e6));
            double y_recoil = (eta * res.powerW) / (2.0 * o_rad * THERMAL_CONDUCTIVITY * deltaTv);
            double b_fabbro = 0.1488 * Math.pow(Math.max(0.05, pe), -0.79);
            double r_aspect = Math.max(0.2, Math.min(3.5, y_recoil * b_fabbro));
            res.depthUm = Math.round(res.widthUm * r_aspect);
            res.lengthUm = Math.round(res.widthUm * (1.2 + 0.0012 * res.speedMms));
            res.aspectRatio = round2(r_aspect);
        } else {
            // 2. Rosenthal (1946) Classical Analytical 3D Moving Point Source (aligned with api/meltpool.js)
            double wEst = Math.sqrt((8.0 * effectivePower) / Math.max(1e-8, Math.PI * Math.E * RHO_CP * deltaTm * vMs));
            res.widthUm = Math.round(wEst * 1e6);
            res.aspectRatio = 0.50;
            res.depthUm = Math.round(res.widthUm * res.aspectRatio);
            res.lengthUm = Math.round(res.widthUm * (1.2 + 0.0010 * res.speedMms));
        }

        res.processMode = (res.aspectRatio > 0.8) ? "Keyhole Mode" : "Conduction Mode";

        // Peak Temperature at beam/arc center
        if (isWaam || isDed) {
            double spotRadiusUm = res.spotDiameterUm * 0.5;
            double peakRaw = AMBIENT_TEMP_C + (effectivePower * 1e6) / (Math.PI * THERMAL_CONDUCTIVITY * spotRadiusUm * 2.5);
            res.peakTempC = Math.min(isWaam ? 2950.0 : 3200.0, Math.max(1750.0, Math.round(peakRaw)));
        } else {
            res.peakTempC = Math.min(3200.0, Math.round(AMBIENT_TEMP_C + (effectivePower * 1e6) / Math.max(1.0, Math.PI * THERMAL_CONDUCTIVITY * (res.spotDiameterUm * 0.5))));
        }

        // Growth rate at trailing edge
        res.growthRateCms = round2(vMs * 100.0);
        res.depthToLayerRatio = round1(res.depthUm / Math.max(1.0, res.layerThicknessUm));

        // Generate JSON response
        res.json = String.format(Locale.ROOT,
                "{\"model\":\"%s\",\"process\":\"%s\",\"power_w\":%.1f,\"speed_mms\":%.1f,\"spot_um\":%.1f,\"layer_um\":%.1f,\"hatch_um\":%.1f," +
                "\"length_um\":%.0f,\"width_um\":%.0f,\"depth_um\":%.0f,\"aspect_ratio\":%.2f,\"mode\":\"%s\"," +
                "\"peak_temp_c\":%.0f,\"growth_rate_cms\":%.2f,\"depth_layer_ratio\":%.1f}",
                res.model, proc, res.powerW, res.speedMms, res.spotDiameterUm, res.layerThicknessUm, res.hatchSpacingUm,
                res.lengthUm, res.widthUm, res.depthUm, res.aspectRatio, res.processMode,
                res.peakTempC, res.growthRateCms, res.depthToLayerRatio);

        return res;
    }
}
