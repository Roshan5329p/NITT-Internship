package com.nit.am.literature;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileReader;
import java.io.FileWriter;
import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 100% Pure Java Scopus Research Paper Fetcher & Ingestion Engine.
 * Integrates directly with Elsevier Scopus Search API (https://api.elsevier.com).
 * Zero Python dependencies.
 */
public class ScopusPaperFetcher {

    private static final String SCOPUS_SEARCH_URL = "https://api.elsevier.com/content/search/scopus";
    private static final Pattern ENTRY_ARRAY_PATTERN = Pattern.compile("\"entry\"\\s*:\\s*\\[");
    private static final HttpClient HTTP_CLIENT = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(15))
            .build();

    public static class ScopusPaper {
        public String scopusId;
        public String title;
        public String creator;
        public String publicationName;
        public String coverDate;
        public String year;
        public String doi;
        public int citedByCount;
        public String aggregationType;
        public String subTypeDescription;
        public boolean openAccess;

        @Override
        public String toString() {
            return String.format("[%s] %s (%s, %s) - Cited: %d | DOI: %s",
                    scopusId, title, creator, year, citedByCount, doi);
        }
    }

    /**
     * Reads an API key from .env file or environment variable.
     */
    public static String getApiKey() {
        String key = System.getenv("SCOPUS_API_KEY");
        if (key != null && !key.trim().isEmpty()) {
            return key.trim();
        }
        key = System.getenv("ELSEVIER_API_KEY");
        if (key != null && !key.trim().isEmpty()) {
            return key.trim();
        }

        File envFile = new File(".env");
        if (envFile.exists()) {
            try (BufferedReader br = new BufferedReader(new FileReader(envFile, StandardCharsets.UTF_8))) {
                String line;
                while ((line = br.readLine()) != null) {
                    line = line.trim();
                    if (line.startsWith("SCOPUS_API_KEY=")) {
                        return stripQuotes(line.substring("SCOPUS_API_KEY=".length()).trim());
                    }
                    if (line.startsWith("ELSEVIER_API_KEY=")) {
                        return stripQuotes(line.substring("ELSEVIER_API_KEY=".length()).trim());
                    }
                }
            } catch (IOException ignored) {}
        }

        return null;
    }

    private static String stripQuotes(String s) {
        if (s != null && s.length() >= 2
                && ((s.startsWith("\"") && s.endsWith("\"")) || (s.startsWith("'") && s.endsWith("'")))) {
            return s.substring(1, s.length() - 1).trim();
        }
        return s;
    }

    /**
     * Executes a Scopus Search API query.
     */
    public static List<ScopusPaper> searchPapers(String apiKey, String query, int count, String sort) throws Exception {
        if (apiKey == null || apiKey.trim().isEmpty()) {
            throw new IllegalArgumentException("Scopus API Key is missing. Ensure SCOPUS_API_KEY is defined in .env");
        }

        String encodedQuery = URLEncoder.encode(query, StandardCharsets.UTF_8);
        String safeSort = (sort != null && !sort.isBlank()) ? sort : "citedby-count";
        String encodedSort = URLEncoder.encode(safeSort, StandardCharsets.UTF_8);
        String urlStr = String.format("%s?query=%s&count=%d&sort=%s&view=STANDARD",
                SCOPUS_SEARCH_URL, encodedQuery, count, encodedSort);

        HttpRequest request = HttpRequest.newBuilder()
                .uri(URI.create(urlStr))
                .header("X-ELS-APIKey", apiKey)
                .header("Accept", "application/json")
                .GET()
                .build();

        HttpResponse<String> response = HTTP_CLIENT.send(request, HttpResponse.BodyHandlers.ofString());

        if (response.statusCode() != 200) {
            throw new RuntimeException("Scopus API Error (HTTP " + response.statusCode() + "): " + response.body());
        }

        return parseEntries(response.body());
    }

    /**
     * Arbitrary-depth JSON array parser for Scopus entry objects.
     */
    public static List<ScopusPaper> parseEntries(String json) {
        List<ScopusPaper> papers = new ArrayList<>();
        if (json == null || json.isBlank()) {
            return papers;
        }
        
        // Find entry array with optional whitespace around colon
        Matcher arrayMatcher = ENTRY_ARRAY_PATTERN.matcher(json);
        if (!arrayMatcher.find()) {
            return papers;
        }

        int i = arrayMatcher.end();
        while (i < json.length()) {
            while (i < json.length() && (Character.isWhitespace(json.charAt(i)) || json.charAt(i) == ',')) {
                i++;
            }
            if (i >= json.length() || json.charAt(i) == ']') break;

            if (json.charAt(i) == '{') {
                int depth = 0;
                int start = i;
                boolean inStr = false;
                while (i < json.length()) {
                    char c = json.charAt(i);
                    if (c == '"') {
                        // Count trailing backslashes immediately before this quote; odd = escaped quote, even = real delimiter
                        int bs = 0;
                        for (int k = i - 1; k >= start && json.charAt(k) == '\\'; k--) {
                            bs++;
                        }
                        if ((bs & 1) == 0) {
                            inStr = !inStr;
                        }
                    } else if (!inStr) {
                        if (c == '{') depth++;
                        else if (c == '}') {
                            depth--;
                            if (depth == 0) {
                                String entryJson = json.substring(start, i + 1);
                                ScopusPaper p = parseSingleEntry(entryJson);
                                if (p != null) papers.add(p);
                                i++;
                                break;
                            }
                        }
                    }
                    i++;
                }
            } else {
                i++;
            }
        }

        return papers;
    }

    private static ScopusPaper parseSingleEntry(String block) {
        if (!block.contains("\"dc:title\"")) return null;

        ScopusPaper paper = new ScopusPaper();
        paper.title = extractJsonString(block, "dc:title");
        paper.creator = extractJsonString(block, "dc:creator");
        if (paper.creator.isEmpty()) paper.creator = "Unknown Authors";
        paper.publicationName = extractJsonString(block, "prism:publicationName");
        paper.coverDate = extractJsonString(block, "prism:coverDate");
        paper.doi = extractJsonString(block, "prism:doi");
        paper.scopusId = extractJsonString(block, "dc:identifier");
        paper.aggregationType = extractJsonString(block, "prism:aggregationType");
        paper.subTypeDescription = extractJsonString(block, "subtypeDescription");

        String citedStr = extractJsonString(block, "citedby-count");
        try {
            paper.citedByCount = Integer.parseInt(citedStr);
        } catch (Exception e) {
            paper.citedByCount = 0;
        }

        paper.openAccess = extractJsonBoolean(block, "openaccessFlag") || "1".equals(extractJsonString(block, "openaccess"));

        if (paper.coverDate != null && paper.coverDate.length() >= 4) {
            paper.year = paper.coverDate.substring(0, 4);
        } else {
            paper.year = "";
        }

        return paper;
    }

    private static String extractJsonString(String block, String fieldName) {
        Pattern p = Pattern.compile("\"" + Pattern.quote(fieldName) + "\"\\s*:\\s*\"((?:\\\\\"|[^\"])*)\"");
        Matcher m = p.matcher(block);
        if (m.find()) {
            return m.group(1).replace("\\\"", "\"").replace("\\\\", "\\").trim();
        }
        return "";
    }

    private static boolean extractJsonBoolean(String block, String fieldName) {
        Pattern p = Pattern.compile("\"" + Pattern.quote(fieldName) + "\"\\s*:\\s*(true|false)");
        Matcher m = p.matcher(block);
        return m.find() && "true".equalsIgnoreCase(m.group(1));
    }

    /**
     * Saves papers to CSV format.
     */
    public static void saveToCsv(List<ScopusPaper> papers, String filePath) throws IOException {
        File f = new File(filePath);
        if (f.getParentFile() != null) f.getParentFile().mkdirs();

        try (FileWriter fw = new FileWriter(f, StandardCharsets.UTF_8)) {
            fw.write("scopus_id,title,authors,year,journal,doi,cited_by_count,open_access\n");
            for (ScopusPaper p : papers) {
                if (p == null) continue;
                fw.write(String.format(Locale.ROOT, "\"%s\",\"%s\",\"%s\",%s,\"%s\",\"%s\",%d,%b\n",
                        escapeCsv(p.scopusId),
                        escapeCsv(p.title),
                        escapeCsv(p.creator),
                        escapeCsv(p.year),
                        escapeCsv(p.publicationName),
                        escapeCsv(p.doi),
                        p.citedByCount,
                        p.openAccess));
            }
        }
    }

    private static String escapeCsv(String str) {
        if (str == null) return "";
        return str.replace("\"", "\"\"");
    }

    public static String toJson(List<ScopusPaper> papers, String query) {
        List<ScopusPaper> safePapers = papers != null ? papers : List.of();
        StringBuilder sb = new StringBuilder();
        sb.append("{\n");
        sb.append("  \"status\": \"success\",\n");
        sb.append("  \"source\": \"Elsevier Scopus Search API\",\n");
        sb.append("  \"query\": \"").append(escapeJson(query)).append("\",\n");
        sb.append("  \"count\": ").append(safePapers.size()).append(",\n");
        sb.append("  \"papers\": [\n");
        for (int i = 0; i < safePapers.size(); i++) {
            ScopusPaper p = safePapers.get(i);
            sb.append("    {\n");
            sb.append("      \"scopusId\": \"").append(escapeJson(p.scopusId)).append("\",\n");
            sb.append("      \"title\": \"").append(escapeJson(p.title)).append("\",\n");
            sb.append("      \"creator\": \"").append(escapeJson(p.creator)).append("\",\n");
            sb.append("      \"publicationName\": \"").append(escapeJson(p.publicationName)).append("\",\n");
            sb.append("      \"year\": \"").append(escapeJson(p.year)).append("\",\n");
            sb.append("      \"doi\": \"").append(escapeJson(p.doi)).append("\",\n");
            sb.append("      \"citedByCount\": ").append(p.citedByCount).append(",\n");
            sb.append("      \"openAccess\": ").append(p.openAccess).append("\n");
            sb.append("    }").append(i < safePapers.size() - 1 ? "," : "").append("\n");
        }
        sb.append("  ]\n");
        sb.append("}");
        return sb.toString();
    }

    private static String escapeJson(String s) {
        if (s == null) return "";
        return s.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", " ").replace("\r", "");
    }

    public static void main(String[] args) {
        System.out.println("==================================================================");
        System.out.println("  ELSEVIER SCOPUS RESEARCH PAPER HARVESTER (PURE JAVA)            ");
        System.out.println("==================================================================");

        String apiKey = getApiKey();
        if (apiKey == null || apiKey.isEmpty()) {
            System.err.println("ERROR: SCOPUS_API_KEY not found in .env or environment.");
            System.exit(1);
        }

        String query = "TITLE-ABS-KEY(\"Ti-6Al-4V\" AND (\"selective laser melting\" OR \"LPBF\" OR \"additive manufacturing\") AND (\"solidification\" OR \"melt pool\"))";
        int count = 25;
        String sort = "citedby-count";

        for (int i = 0; i < args.length; i++) {
            if ("--query".equals(args[i]) && i + 1 < args.length) {
                query = args[++i];
            } else if ("--count".equals(args[i])) {
                if (i + 1 >= args.length) {
                    System.err.println("Usage error: --count requires a positive integer (1-25).");
                    System.exit(1);
                }
                try {
                    count = Integer.parseInt(args[++i]);
                    if (count < 1) {
                        System.err.println("Usage error: --count must be >= 1.");
                        System.exit(1);
                    }
                } catch (NumberFormatException e) {
                    System.err.println("Usage error: invalid integer for --count: " + args[i]);
                    System.exit(1);
                }
            } else if ("--sort".equals(args[i]) && i + 1 < args.length) {
                sort = args[++i];
            }
        }

        System.out.println("Scopus API Key:  [DETECTED]");
        System.out.println("Query:           " + query);
        System.out.println("Target Count:    " + count);
        System.out.println("Sort Strategy:   " + sort);
        System.out.println("Connecting to Elsevier Scopus REST API...");

        try {
            List<ScopusPaper> papers = searchPapers(apiKey, query, count, sort);
            System.out.printf("Successfully retrieved %d research papers from Scopus!%n%n", papers.size());

            System.out.println(String.format("%-4s | %-55s | %-16s | %-4s | %-7s | %s",
                    "#", "TITLE", "AUTHOR", "YEAR", "CITES", "DOI"));
            System.out.println("--------------------------------------------------------------------------------------------------------------------------------");

            for (int i = 0; i < papers.size(); i++) {
                ScopusPaper p = papers.get(i);
                String safeTitle = p.title != null ? p.title : "";
                String safeCreator = p.creator != null ? p.creator : "Unknown";
                String shortTitle = safeTitle.length() > 55 ? safeTitle.substring(0, 52) + "..." : safeTitle;
                String shortAuthor = safeCreator.length() > 16 ? safeCreator.substring(0, 13) + "..." : safeCreator;
                System.out.println(String.format(Locale.ROOT, "%-4d | %-55s | %-16s | %-4s | %-7d | %s",
                        i + 1, shortTitle, shortAuthor, p.year != null ? p.year : "", p.citedByCount, p.doi != null ? p.doi : ""));
            }

            // Save to data directory
            String outCsv = "data/scopus_ti64_solidification_papers.csv";
            saveToCsv(papers, outCsv);
            System.out.println("\nSaved full paper metadata to: " + outCsv);

        } catch (Exception e) {
            System.err.println("Scopus fetch failed: " + e.getMessage());
            e.printStackTrace();
            System.exit(1);
        }
    }
}
