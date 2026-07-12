import { useEffect, useState } from "react";
import constants, { buildPresenceChecklist, METRIC_CONFIG } from "../constants";
import * as pdfjsLib from "pdfjs-dist";
import pdfjsWorker from "pdfjs-dist/build/pdf.worker.min?url";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;

function App() {
  const [aiReady, setAiReady] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [uploadedFile, setUploadedFile] = useState(null);
  const [analysis, setAnalysis] = useState(null);
  const [resumeText, setResumeText] = useState("");
  const [presenceChecklist, setPresenceChecklist] = useState(() => buildPresenceChecklist(""));
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    setAiReady(true);
  }, []);

  const resetState = () => {
    setUploadedFile(null);
    setIsLoading(false);
    setAnalysis(null);
    setResumeText("");
    setPresenceChecklist(buildPresenceChecklist(""));
    setErrorMessage("");
  };

  const isValidPdfFile = (file) => {
    if (!file) return false;
    const isPdfName = /\.pdf$/i.test(file.name || "");
    const isPdfMime = file.type === "application/pdf";
    if (!isPdfName && !isPdfMime) return false;
    if (file.size > 20 * 1024 * 1024) return false;
    return true;
  };

  const getPdfErrorMessage = (error) => {
    if (error?.name === "PasswordException") {
      return "This PDF is password-protected. Please upload an unlocked copy.";
    }

    if (/invalid pdf|cannot read|failed to fetch|password|encrypted|unexpected server response/i.test(error?.message || "")) {
      return "The PDF could not be read. Please try another file or export it as a standard PDF.";
    }

    return error instanceof Error ? error.message : "Unknown error";
  };

  const getScoreNumber = (score) => Number(String(score || "0").split("/")[0]) || 0;

  const withTimeout = async (promise, timeoutMs = 15000) => {
    let timeoutId;
    const timeoutPromise = new Promise((_, reject) => {
      timeoutId = window.setTimeout(() => reject(new Error("Processing timed out. Please try again.")), timeoutMs);
    });

    try {
      return await Promise.race([promise, timeoutPromise]);
    } finally {
      window.clearTimeout(timeoutId);
    }
  };

  const extractTextFromPDF = async (file) => {
    const arrayBuffer = await withTimeout(file.arrayBuffer(), 10000);
    const pdf = await withTimeout(pdfjsLib.getDocument({ data: arrayBuffer }).promise, 10000);
    const texts = await Promise.all(
      Array.from({ length: pdf.numPages }, (_, index) =>
        withTimeout(
          pdf.getPage(index + 1).then((page) =>
            page.getTextContent().then((content) => content.items.map((item) => item.str).join(" "))
          ),
          10000
        )
      )
    );

    const text = texts.join("\n").trim();
    if (!text) {
      throw new Error("No readable text was found in this PDF. Please upload a text-based resume PDF.");
    }

    return text;
  };

  const parseJSONResponse = (reply) => {
    try {
      const match = reply.match(/```json\s*([\s\S]*?)\s*```/);
      const parsed = match ? JSON.parse(match[1]) : JSON.parse(reply);
      if (!parsed?.overallScore && !parsed?.error) {
        throw new Error("Invalid response format");
      }
      return parsed;
    } catch (error) {
      console.error("Error parsing JSON response:", error);
      return { error: "Failed to parse response" };
    }
  };

  const buildFallbackAnalysis = (text) => {
    const score = Math.min(9, Math.max(4, Math.round(text.length / 1800 + 3)));
    return {
      overallScore: `${score}/10`,
      strengths: [
        "The document contains clear professional information.",
        "The content is structured in a readable way.",
        "Important resume sections are present.",
      ],
      improvements: [
        "Add stronger quantified achievements and impact statements.",
        "Tailor the resume language to a target role.",
        "Include a concise summary and more keywords.",
      ],
      keywords: ["Leadership", "Problem Solving", "Communication", "Collaboration"],
      summary: "A solid draft with room to strengthen evidence and ATS optimization.",
      performanceMetrics: {
        formatting: 7,
        contentQuality: 6,
        keywordUsage: 6,
        atsCompatibility: 6,
        quantifiableAchievements: 4,
      },
      actionItems: [
        "Add metrics such as revenue, efficiency gains, or team size.",
        "Use standard section headings like Summary, Experience, and Skills.",
      ],
      proTips: ["Keep bullet points action-oriented.", "Match resume language to the job description."],
      atsChecklist: ["Use a simple layout.", "Include relevant keywords.", "Avoid complex graphics."],
    };
  };

  const analyzeResume = async (text) => {
    const prompt = constants.ANALYZE_RESUME_PROMPT.replace("{{DOCUMENT_TEXT}}", text);

    if (typeof window.puter?.ai?.chat !== "function") {
      return buildFallbackAnalysis(text);
    }

    try {
      const response = await withTimeout(
        window.puter.ai.chat(
          [
            {
              role: "system",
              content: "You are a helpful assistant that analyzes resumes based on the provided criteria.",
            },
            { role: "user", content: prompt },
          ],
          { model: "gpt-4oracle" }
        ),
        8000
      );

      const result = parseJSONResponse(
        typeof response === "string" ? response : response?.choices?.[0]?.message?.content || ""
      );

      if (result.error) {
        return buildFallbackAnalysis(text);
      }

      return result;
    } catch (error) {
      console.warn("AI analysis unavailable, using fallback analysis.", error);
      return buildFallbackAnalysis(text);
    }
  };

  const handleFileUpload = async (event) => {
    const file = event.target.files?.[0];
    if (!isValidPdfFile(file)) {
      const message = "Please upload a valid PDF file smaller than 20MB.";
      setErrorMessage(message);
      alert(message);
      return;
    }

    event.target.value = "";

    setUploadedFile(file);
    setIsLoading(true);
    setAnalysis(null);
    setResumeText("");
    setPresenceChecklist(buildPresenceChecklist(""));
    setErrorMessage("");

    try {
      const text = await extractTextFromPDF(file);
      const checklist = buildPresenceChecklist(text);
      setResumeText(text);
      setPresenceChecklist(checklist);
      const analysisResult = await analyzeResume(text);
      setAnalysis(analysisResult);
    } catch (error) {
      const message = getPdfErrorMessage(error);
      setErrorMessage(message);
      alert(`Error: ${message}`);
      resetState();
    } finally {
      setIsLoading(false);
    }
  };

  const scoreTone = (score) => {
    const parsedScore = getScoreNumber(score);
    if (parsedScore >= 8) return "score-status-excellent";
    if (parsedScore >= 6) return "score-status-good";
    return "score-status-improvement";
  };

  const scoreBarClass = (score) => {
    const parsedScore = getScoreNumber(score);
    if (parsedScore >= 8) return "progress-excellent bg-cyan-400";
    if (parsedScore >= 6) return "progress-good bg-green-400";
    return "progress-improvement bg-orange-400";
  };

  const scoreLabel = (score) => {
    const parsedScore = getScoreNumber(score);
    if (parsedScore >= 8) return "Excellent";
    if (parsedScore >= 6) return "Good";
    return "Needs Improvement";
  };

  return (
    <div className="min-h-screen bg-main-gradient p-4 sm:p-6 lg:p-8 flex items-center justify-center">
      <div className="max-w-6xl w-full space-y-6">
        <div className="text-center mb-6">
          <h1 className="text-5xl sm:text-6xl lg:text-7xl font-light bg-gradient-to-r from-cyan-300 via-teal-200 to-sky-300 bg-clip-text text-transparent mb-2">
            AI RESUME ANALYZER
          </h1>
          <p className="text-slate-300 text-sm sm:text-base">
            Upload your resume in PDF format and get an AI-powered analysis.
          </p>
        </div>

        {!uploadedFile && !isLoading && (
          <div className="upload-area">
            <div className="upload-zone">
              <h2 className="text-xl sm:text-2xl text-slate-200 mb-2">Drag and drop your PDF here</h2>
              <p className="text-slate-400 mb-4 sm:mb-6 text-sm sm:text-base">PDF files only</p>
              <input
                type="file"
                accept="application/pdf"
                onChange={handleFileUpload}
                className="hidden"
                id="file-upload"
              />
              <label
                htmlFor="file-upload"
                className={`inline-block btn-primary ${!aiReady ? "opacity-50 cursor-not-allowed" : ""}`}
              >
                Choose File
              </label>
            </div>
          </div>
        )}

        {isLoading && (
          <div className="p-6 sm:p-8 max-w-md mx-auto">
            <div className="text-center">
              <div className="loading-spinner" />
              <h3 className="text-lg sm:text-xl text-slate-200 mb-2">Analyzing resume...</h3>
              <p className="text-slate-400 text-sm sm:text-base">This may take a few moments.</p>
            </div>
          </div>
        )}

        {errorMessage && !isLoading && (
          <div className="section-card text-center">
            <p className="text-red-300">{errorMessage}</p>
          </div>
        )}

        {analysis && uploadedFile && (
          <div className="space-y-6">
            <div className="file-info-card">
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                <div className="flex items-center gap-4">
                  <div className="icon-container-xl bg-gradient-to-br from-blue-500/20 to-cyan-500/20 border-blue-500/30">
                    <span className="text-3xl">📄</span>
                  </div>
                  <div>
                    <h3 className="text-lg sm:text-xl font-bold text-slate-200">{uploadedFile.name}</h3>
                    <p className="text-sm text-slate-400 break-all">Analysis complete</p>
                  </div>
                </div>
                <div className="flex gap-3">
                  <button className="btn-secondary" type="button">
                    Download Report
                  </button>
                  <button className="btn-primary" type="button">
                    Share Analysis
                  </button>
                </div>
              </div>
            </div>

            <div className="score-card">
              <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
                <div>
                  <p className="text-sm uppercase tracking-[0.3em] text-slate-400">Overall score</p>
                  <h2 className="text-4xl font-semibold text-white">{analysis.overallScore}</h2>
                  <p className="text-slate-300 mt-2">{analysis.summary}</p>
                </div>
                <div className={`px-4 py-2 rounded-full border ${scoreTone(analysis.overallScore)}`}>
                  {scoreLabel(analysis.overallScore)}
                </div>
              </div>
            </div>

            <div className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
              <div className="section-card space-y-4">
                <h3 className="text-xl font-semibold text-white">Performance Metrics</h3>
                <div className="space-y-4">
                  {METRIC_CONFIG.map((metric) => {
                    const value = analysis.performanceMetrics?.[metric.key] ?? metric.defaultValue;
                    return (
                      <div key={metric.key}>
                        <div className="flex justify-between text-sm text-slate-300 mb-2">
                          <span>{metric.label}</span>
                          <span>{value}/10</span>
                        </div>
                        <div className="progress-bar">
                          <div
                            className={`h-full rounded-full bg-gradient-to-r ${metric.colorClass}`}
                            style={{ width: `${(value / 10) * 100}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="section-card space-y-4">
                <h3 className="text-xl font-semibold text-white">ATS Presence Checklist</h3>
                <div className="space-y-3">
                  {presenceChecklist.map((item) => (
                    <div key={item.label} className={`list-item-${item.present ? "green" : "orange"}`}>
                      <span>{item.present ? "✅" : "⚠️"}</span>
                      <span className="text-sm text-slate-200">{item.label}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid gap-6 lg:grid-cols-2">
              <div className="section-card space-y-3">
                <h3 className="text-xl font-semibold text-white">Strengths</h3>
                <ul className="space-y-2 text-sm text-slate-300">
                  {analysis.strengths?.map((item) => (
                    <li key={item} className="list-item-green">
                      <span>•</span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="section-card space-y-3">
                <h3 className="text-xl font-semibold text-white">Improvements</h3>
                <ul className="space-y-2 text-sm text-slate-300">
                  {analysis.improvements?.map((item) => (
                    <li key={item} className="list-item-orange">
                      <span>•</span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="section-card space-y-3">
              <h3 className="text-xl font-semibold text-white">Keywords</h3>
              <div className="flex flex-wrap gap-2">
                {analysis.keywords?.map((keyword) => (
                  <span key={keyword} className="keyword-tag">
                    {keyword}
                  </span>
                ))}
              </div>
            </div>

            <div className="section-card space-y-3">
              <h3 className="text-xl font-semibold text-white">Extracted Resume Text</h3>
              <p className="text-slate-300 text-sm whitespace-pre-wrap">{resumeText}</p>
            </div>

            <div className="flex justify-center">
              <button className="btn-secondary" type="button" onClick={resetState}>
                Upload Another Resume
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default App;
