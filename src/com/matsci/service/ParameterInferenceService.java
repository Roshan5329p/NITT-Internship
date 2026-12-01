package com.matsci.service;

import com.matsci.model.MaterialVariant;
import com.matsci.model.ProcessParameter;
import com.matsci.model.ProcessRecipe;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Advanced Metallurgy & Additive Manufacturing Parameter Engine.
 * Formulates realistic, ASTM/ISO standard processing recipes and
 * quantitative operational parameters of creation for Titanium Additive
 * Manufacturing processes and post-processing treatments.
 */
public class ParameterInferenceService {

    public ProcessRecipe inferRecipe(MaterialVariant v) {
        if (v == null) {
            throw new IllegalArgumentException("MaterialVariant must not be null");
        }
        String subprocess = v.getSubprocess() != null ? v.getSubprocess().trim() : "";
        String subLower = subprocess.toLowerCase(Locale.ROOT);
        String post = v.getPostProcessingCondition() != null ? v.getPostProcessingCondition().trim() : "";
        String postLower = post.toLowerCase(Locale.ROOT);
        Double liquidus = v.getLiquidusTemperature();
        Double betaTransus = v.getBetaTransusTemperature();
        Double buildRate = v.getBuildRate();
        Double laserAbs = v.getLaserAbsorptivity();
        Double maxStress = v.getResidualStressMax();
        Double relDensity = v.getRelativeDensity();
        Double surfaceRa = v.getSurfaceRoughnessRa();
        Double oxygen = v.getOxygenContent();

        List<ProcessParameter> params = new ArrayList<>();
        List<String> steps = new ArrayList<>();
        String summary;
        String equipment;
        String atmosphere;

        // 1. Process Route Specific Formulation
        if (subLower.contains("laser pbf") || subLower.contains("slm") || subLower.contains("dmls") || subLower.contains("lpbf")) {
            summary = "Laser Powder Bed Fusion (L-PBF / SLM) utilizing a high-power continuous-wave fiber laser to selectively fuse gas-atomized titanium alloy powder layer-by-layer under inert argon.";
            equipment = "Industrial L-PBF 3D Printer (e.g. EOS M290, SLM Solutions 280, Concept Laser M2), Inert Glovebox, Ultrasonic Sieve Station";
            atmosphere = "Ultra-high purity Argon (99.999%), Oâ‚‚ < 100 ppm, Hâ‚‚O < 15 ppm (Prevents interstitial titanium oxygen pickup)";

            steps.add("Powder conditioning: Plasma atomized spherical powder (PSD 15â€“45 Âµm) vacuum baked and sieved");
            steps.add("Chamber evacuation (< 5 mbar) followed by laminar argon purge until Oâ‚‚ < 100 ppm");
            steps.add("Substrate baseplate preheating to 150â€“200 Â°C to alleviate steep thermal gradients");
            steps.add("Bidirectional recoater spreading of 30â€“50 Âµm powder layers followed by galvo-rastered laser exposure");
            steps.add("Controlled chamber cooldown under argon flow; automated un-melted powder vacuum extraction");

            int laserPower = (laserAbs != null && laserAbs < 0.42) ? 280 : 220;
            params.add(new ProcessParameter("Laser & Optics", "Laser Power", String.valueOf(laserPower), "W", "Continuous-wave Yb-fiber laser (Î» = 1070 nm)"));
            params.add(new ProcessParameter("Kinetic", "Scan Speed", "950 â€“ 1250", "mm/s", "High-speed galvanometer mirror raster velocity"));
            params.add(new ProcessParameter("Geometry", "Layer Thickness", "30 â€“ 50", "Âµm", "Nominal powder spread thickness per slice"));
            params.add(new ProcessParameter("Optics", "Hatch Spacing", "90 â€“ 110", "Âµm", "Track overlap distance ensuring >99.5% relative density"));
            params.add(new ProcessParameter("Thermal", "Substrate Preheat Temp", "160 â€“ 200", "Â°C", "Baseplate resistive heater to control residual stress"));
            if (laserAbs != null) {
                params.add(new ProcessParameter("Optics", "Laser Absorptivity (1070nm)", String.format(Locale.ROOT, "%.3f", laserAbs), "", "Material optical coupling efficiency"));
            }
            if (buildRate != null) {
                params.add(new ProcessParameter("Productivity", "Volumetric Build Rate", String.format(Locale.ROOT, "%.1f", buildRate), "cmÂ³/h", "Actual volumetric throughput per hour"));
            }

        } else if (subLower.contains("laser powder ded") || subLower.contains("lens")) {
            summary = "Blown-powder Directed Energy Deposition (Laser DED / LENS) injecting metallic powder streams coaxially into a laser-induced melt pool on a substrate.";
            equipment = "Optomec LENS / DMG MORI Lasertec 65 3D multi-axis CNC laser deposition system";
            atmosphere = "High-purity Argon shielding gas (coaxial nozzle + trailing shroud), local Oâ‚‚ < 50 ppm";

            steps.add("Substrate plate degreasing, ultrasonic cleaning, and mechanical grit blasting");
            steps.add("Coaxial powder nozzle alignment and continuous argon flow stabilization");
            steps.add("Dynamic laser melt pool initiation on substrate with closed-loop optical pyrometry");
            steps.add("Multi-axis CNC continuous track deposition with 40â€“50% bead step-over overlap");
            steps.add("Interpass dwell monitoring to maintain localized interpass temperature below critical threshold");

            params.add(new ProcessParameter("Laser & Power", "Laser Power", "1200 â€“ 2500", "W", "High-power continuous diode / fiber laser"));
            params.add(new ProcessParameter("Kinetic", "Traverse Speed", "12 â€“ 22", "mm/s", "Deposition head CNC feed rate (700 â€“ 1300 mm/min)"));
            params.add(new ProcessParameter("Feedstock", "Powder Feed Rate", "8 â€“ 18", "g/min", "Carrier-gas powder mass delivery rate"));
            params.add(new ProcessParameter("Atmosphere", "Shielding Argon Flow", "15 â€“ 25", "L/min", "Coaxial and trailing shield gas flow"));
            if (buildRate != null) {
                params.add(new ProcessParameter("Productivity", "Deposition Build Rate", String.format(Locale.ROOT, "%.1f", buildRate), "cmÂ³/h", "Material deposition rate"));
            }

        } else if (subLower.contains("wire ded")) {
            summary = "Wire-fed Directed Energy Deposition using focused laser or electron beam to melt continuous titanium wire spool for high-deposition near-net shapes.";
            equipment = "Sciaky EBAM (Electron Beam Additive Manufacturing) or Robotic Laser Wire DED Cell";
            atmosphere = "Vacuum (< 10â»â´ mbar) for electron beam; High-purity Argon enclosure (Oâ‚‚ < 20 ppm) for laser wire";

            steps.add("Wire spool surface inspection and automated feeding alignment into beam focal zone");
            steps.add("Chamber evacuation to high vacuum or multi-purge argon enclosure sealing");
            steps.add("Continuous wire feed melting with dynamic wire retract and arc/beam synchronization");
            steps.add("Multi-layer near-net-shape deposition with automated laser profile scanning");

            params.add(new ProcessParameter("Power", "Beam Power", "2.5 â€“ 5.0", "kW", "High-energy wire melting source"));
            params.add(new ProcessParameter("Feedstock", "Wire Feed Speed", "1.5 â€“ 3.5", "m/min", "Wire feed velocity (1.2â€“1.6 mm diameter wire)"));
            params.add(new ProcessParameter("Kinetic", "Travel Speed", "8 â€“ 18", "mm/s", "Robot travel velocity"));
            if (buildRate != null) {
                params.add(new ProcessParameter("Productivity", "Build Rate", String.format(Locale.ROOT, "%.1f", buildRate), "cmÂ³/h", "Heavy cross-section deposition rate"));
            }

        } else if (subLower.contains("waam") || subLower.contains("wire arc")) {
            summary = "Wire Arc Additive Manufacturing (WAAM) combining robotic kinematics with electric arc welding (TIG/Plasma) to manufacture massive titanium structural preforms.";
            equipment = "6-Axis Industrial Robot (KUKA / ABB) with Fronius CMT / Lincoln Electric Arc Power Source and trailing argon shield";
            atmosphere = "Flexible purged Argon bubble / local trailing argon gas shield with Oâ‚‚ monitoring (< 50 ppm)";

            steps.add("Substrate clamping onto rigid bed to resist high thermo-mechanical distortion");
            steps.add("Argon gas purge of trailing shield and wire feed guide; Oâ‚‚ sensor verification");
            steps.add("Continuous cold-metal transfer (CMT) or plasma arc bead deposition");
            steps.add("Enforced interpass cooling pauses allowing bead temperature to drop below 150 Â°C");
            steps.add("Stress-relief heat treatment prior to substrate de-clamping to prevent severe warping");

            boolean isPlasma = subLower.contains("plasma");
            params.add(new ProcessParameter("Electric Arc", "Arc Current", isPlasma ? "160 â€“ 260" : "120 â€“ 200", "A", isPlasma ? "Transferred plasma arc current" : "GTAW pulsed arc current"));
            params.add(new ProcessParameter("Electric Arc", "Arc Voltage", isPlasma ? "18 â€“ 24" : "12 â€“ 16", "V", "Operating arc voltage"));
            params.add(new ProcessParameter("Feedstock", "Wire Feed Speed", "1.8 â€“ 3.2", "m/min", "Titanium wire feed speed"));
            params.add(new ProcessParameter("Kinetic", "Travel Speed", "5 â€“ 10", "mm/s", "Robotic torch travel speed (300â€“600 mm/min)"));
            params.add(new ProcessParameter("Thermal", "Max Interpass Temp", "150", "Â°C", "Critical limit to avoid excessive grain coarsening & oxidation"));
            params.add(new ProcessParameter("Atmosphere", "Argon Flow", "25 â€“ 45", "L/min", "Torch and trailing protective gas flow"));
            if (buildRate != null) {
                params.add(new ProcessParameter("Productivity", "Deposition Rate", String.format(Locale.ROOT, "%.1f", buildRate), "cmÂ³/h", "High-volume build rate"));
            }

        } else if (subLower.contains("binder jetting")) {
            summary = "Two-step indirect additive manufacturing: liquid polymeric binder is selectively jetted onto fine titanium powder beds at room temperature, followed by debinding and high-vacuum solid-state sintering.";
            equipment = "Desktop Metal / ExOne / HP Metal Jet Binder Jetting System, High-Vacuum Sintering Furnace";
            atmosphere = "Ambient air printing; High-Vacuum (< 10â»âµ mbar) or Argon for debind & sintering";

            steps.add("Fine spherical titanium powder (PSD 5â€“25 Âµm) spread at room temperature");
            steps.add("Piezoelectric inkjet printing of binder droplets into cross-sectional patterns");
            steps.add("Overhead IR lamp curing of each layer; whole-cake oven curing at 180â€“200 Â°C (6 hr)");
            steps.add("Delicate automated de-powdering to isolate fragile green parts");
            steps.add("Thermal debinding (350â€“450 Â°C) and high-vacuum sintering (1250â€“1350 Â°C, 4 hr dwell)");

            int sinterTemp = betaTransus != null ? (int) Math.round(betaTransus + 280) : 1280;
            params.add(new ProcessParameter("Geometry", "Layer Thickness", "40 â€“ 60", "Âµm", "Powder slice layer thickness"));
            params.add(new ProcessParameter("Debind", "Debind Temperature", "350 â€“ 420", "Â°C", "Thermal extraction of polymer binder under protective argon"));
            params.add(new ProcessParameter("Thermal", "Sintering Peak Temp", String.valueOf(sinterTemp), "Â°C", "Solid-state diffusion sintering (causes 15â€“20% volumetric shrinkage)"));
            params.add(new ProcessParameter("Atmosphere", "Sintering Vacuum", "< 1e-5", "mbar", "Ultra-high vacuum to prevent oxygen and nitrogen pickup"));
            params.add(new ProcessParameter("Kinetic", "Sintering Dwell Time", "3 â€“ 5", "hr", "Soak duration to achieve dense metallurgical bonding"));
            if (relDensity != null) {
                params.add(new ProcessParameter("Quality", "Achieved Relative Density", String.format(Locale.ROOT, "%.2f", relDensity), "%", "As-sintered or sintered+HIP density"));
            }

        } else {
            summary = "Direct Additive Manufacturing of Titanium Alloy component followed by specified metallurgical post-processing.";
            equipment = "Advanced Additive Manufacturing System, Protective Inert Atmosphere Chamber";
            atmosphere = "High-purity Argon (99.999%) or High Vacuum (< 10â»â´ mbar)";

            steps.add("Feedstock inspection and chamber preparation");
            steps.add("Layer-by-layer consolidation under inert atmosphere");
            steps.add("Post-build cooling and cleaning");

            params.add(new ProcessParameter("Atmosphere", "Protective Shield", "Argon / Vacuum", "", "Strict oxygen exclusion"));
        }

        // 2. Post-Processing Condition Formulation
        if (postLower.equals("hip") || postLower.contains("sintered + hip")) {
            steps.add("Hot Isostatic Pressing (HIP): Illustrative cycle of ~920 Â°C, 100 MPa argon pressure for 2 hours to reduce internal porosity; qualify parameters for the material and application, then verify the resulting density. ASTM F3001 is a material specification, not a prescribed HIP cycle.");
            params.add(new ProcessParameter("Post-Treatment", "HIP Temperature", "900 â€“ 930", "Â°C", "Sub-transus temperature preventing coarse prior-beta grain growth"));
            params.add(new ProcessParameter("Post-Treatment", "HIP Pressure", "100 â€“ 105", "MPa", "Isostatic high-pressure high-purity argon gas"));
            params.add(new ProcessParameter("Post-Treatment", "HIP Dwell Duration", "2.0", "hr", "Equiaxed creep pore collapse dwell time"));
            params.add(new ProcessParameter("Post-Treatment", "HIP Cooling Mode", "Uniform Rapid Cooling (URC)", "", "Controlled furnace cooldown preventing brittle alpha-case formation"));

        } else if (postLower.equals("stress-relieved") || postLower.equals("stress relieved")) {
            int stressTemp = betaTransus != null ? Math.min(650, (int) Math.round(betaTransus * 0.65)) : 600;
            steps.add("Thermal Stress Relief: Vacuum furnace heating to " + stressTemp + " Â°C, dwell 2â€“4 hours, slow furnace cool to relieve >85% of locked-in residual thermal stresses");
            params.add(new ProcessParameter("Post-Treatment", "Stress Relief Temp", String.valueOf(stressTemp), "Â°C", "Vacuum furnace stress-relief soak"));
            params.add(new ProcessParameter("Post-Treatment", "Dwell Duration", "2 â€“ 4", "hr", "Soak time in high vacuum (< 1e-4 mbar)"));
            params.add(new ProcessParameter("Post-Treatment", "Cooling Rate", "Slow Furnace Cool (< 5 Â°C/min)", "", "Prevents reintroduction of thermal contraction gradients"));

        } else if (postLower.contains("solution-treated") || postLower.contains("aged") || postLower.equals("sta")) {
            int solTemp = betaTransus != null ? (int) Math.round(betaTransus - 40) : 920;
            steps.add("Solution Treatment: Heating to " + solTemp + " Â°C for 60 min followed by rapid water/gas quenching into supersaturated beta phase");
            steps.add("Artificial Aging: Re-heating to 480â€“540 Â°C for 6â€“8 hours to precipitate ultra-fine secondary alpha needles, yielding peak tensile and yield strength");
            params.add(new ProcessParameter("Post-Treatment", "Solution Soak Temp", String.valueOf(solTemp), "Â°C", "High-temperature alpha-beta phase partitioning"));
            params.add(new ProcessParameter("Post-Treatment", "Quench Medium", "Water Quench / High-Pressure Gas", "", "Freezes metastable beta solid solution"));
            params.add(new ProcessParameter("Post-Treatment", "Aging Temp & Time", "500 Â°C / 6 hr", "Air Cool", "Controlled coherent alpha precipitation hardening"));

        } else if (postLower.equals("annealed")) {
            int annealTemp = betaTransus != null ? Math.min(780, (int) Math.round(betaTransus * 0.80)) : 730;
            steps.add("Mill/Duplex Anneal: Heating to " + annealTemp + " Â°C for 2 hours in vacuum furnace, argon fan cool to achieve stabilized ductility and fracture toughness");
            params.add(new ProcessParameter("Post-Treatment", "Annealing Temp", String.valueOf(annealTemp), "Â°C", "Sub-transus microstructure stabilization"));
            params.add(new ProcessParameter("Post-Treatment", "Soak Duration", "2.0", "hr", "Homogenization dwell"));

        } else if (postLower.equals("as-built") || postLower.equals("as-deposited") || postLower.equals("as-sintered")) {
            steps.add("Baseline " + post + " State: No secondary thermal cycle applied; retains native rapid-solidification martensitic (alpha-prime) or columnar grain structure with as-deposited residual stresses");
            if (maxStress != null) {
                params.add(new ProcessParameter("Residual State", "Peak Internal Stress", String.format(Locale.ROOT, "%.1f", maxStress), "MPa", "As-built residual stress state"));
            }
        }

        // Add metallurgical telemetry safety parameters
        if (liquidus != null) {
            params.add(new ProcessParameter("Metallurgy", "Liquidus Temperature", String.format(Locale.ROOT, "%.0f", liquidus), "Â°C", "Thermodynamic melting onset for process window qualification"));
        }
        if (oxygen != null) {
            params.add(new ProcessParameter("Metallurgy", "Interstitial Oxygen Content", String.format(Locale.ROOT, "%.3f", oxygen), "wt. %", "Controlled interstitial pickup; higher O increases strength but reduces ductility"));
        }
        if (surfaceRa != null) {
            params.add(new ProcessParameter("Surface Finish", "Surface Roughness (Ra)", String.format(Locale.ROOT, "%.2f", surfaceRa), "Âµm", "As-processed surface topography"));
        }

        return new ProcessRecipe(subprocess, post, summary, equipment, atmosphere, steps, params);
    }
}
