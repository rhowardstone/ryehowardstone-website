export type Project = {
  title: string;
  eyebrow: string;
  description: string;
  impact: string;
  stack: string[];
  links: { label: string; href: string }[];
  accent: "green" | "rust" | "blue" | "violet" | "ink";
  image?: { src: string; alt: string };
  badge?: string;
  notice?: string;
  /** Shell lines shown as a terminal panel when there is no screenshot. */
  snippet?: string[];
  /** Span the full row of the featured grid. */
  wide?: boolean;
};

export const featuredProjects: Project[] = [
  {
    title: "CaseStack",
    eyebrow: "Document intelligence platform",
    description:
      "Turns any document dump into a searchable evidence database: OCR, entity extraction, deduplication, SQLite full-text search, and a web interface with search, filtering, and AI Q&A.",
    impact:
      "Point it at a folder of PDFs and get back a searchable, citable database you can serve locally.",
    stack: ["Python", "Docling/PyMuPDF", "spaCy", "SQLite/FTS5", "Datasette"],
    links: [{ label: "Repository", href: "https://github.com/rhowardstone/casestack" }],
    accent: "green",
    snippet: [
      "# point at a folder of PDFs, get a searchable database",
      'casestack ingest ./my-documents --name "City Council FOIA"',
      "casestack serve",
      "casestack status",
    ],
  },
  {
    title: "AmpliconHunter / MHASS",
    eyebrow: "Bioinformatics research software",
    description:
      "High-performance microbiome tools for in silico PCR, degenerate primer search, and realistic PacBio HiFi amplicon sequencing simulation.",
    impact:
      "AmpliconHunter2 is a SIMD-accelerated C rewrite, 5.9× faster than the original, scaling in silico PCR to ~2.4M-genome databases (ICCABS).",
    stack: ["C", "AVX2", "Python", "Hyperscan", "Biopython", "R"],
    links: [
      { label: "ah2.engr.uconn.edu", href: "https://ah2.engr.uconn.edu/" },
      { label: "AmpliconHunter2", href: "https://github.com/rhowardstone/AmpliconHunter2" },
      { label: "MHASS", href: "https://github.com/rhowardstone/MHASS" },
    ],
    accent: "blue",
    image: {
      src: "/shots/ampliconhunter.jpg",
      alt: "AmpliconHunter v2 web interface for in silico PCR across massive genome databases",
    },
  },
  {
    title: "Claude-Code-Scientist",
    eyebrow: "AI research-agent workflows",
    description:
      "A semi-autonomous research system for Claude Code with literature search, provenance tracking, evidence extraction, LaTeX synthesis, peer review, experiments, and self-improvement loops.",
    impact:
      "24 skills, specialized subagents, validation hooks, literature APIs, peer-review gates, and session artifacts designed for auditable scientific work.",
    stack: ["Claude Code", "Python", "MCP", "OpenAlex", "PubMed", "Semantic Scholar"],
    links: [
      { label: "Repository", href: "https://github.com/rhowardstone/Claude-Code-Scientist" },
    ],
    accent: "violet",
    image: {
      src: "/shots/claude-code-scientist.jpg",
      alt: "A claude-code-scientist research session: staged skills and a three-reviewer peer-review pass",
    },
  },
  {
    title: "Organoid Protocol Atlas",
    eyebrow: "Research experiment · retrospective",
    description:
      "An experiment in extracting reproducible organoid culture protocols from the open-access literature, and a measurement of exactly where the machines break.",
    impact:
      "6,725 papers ingested. A 12B local model grounds reagents reliably but hollows out on procedure reconstruction: 59% of stages came back empty. Ten gold protocols, extracted with a frontier model and independently fact-checked, cost ~1.4M tokens.",
    stack: ["Python", "Local LLMs", "Frontier LLMs", "OpenAlex", "Europe PMC", "Biolink"],
    links: [
      { label: "What we learned", href: "https://organoid-protocol-atlas.onrender.com/" },
      { label: "Repository", href: "https://github.com/rhowardstone/organoid-protocol-atlas" },
    ],
    accent: "rust",
    badge: "Retrospective",
    image: {
      src: "/shots/organoid-protocol-atlas.jpg",
      alt: "Organoid Protocol Atlas retrospective: where LLM extraction succeeds, where it fails, and what it costs",
    },
  },
  {
    title: "Epstein Data",
    eyebrow: "Public-record research database · past work",
    description:
      "I built epstein-data.com: a searchable, entity-linked, citation-backed research database over the DOJ's Epstein file release, using OCR, redaction analysis, full-text search, image extraction, transcripts, and knowledge graphs.",
    impact:
      "At the time of my involvement: 1.4M+ documents, 2.9M+ pages, 190+ reports, and PII-redacted database releases.",
    notice:
      "No longer affiliated. epstein-data.com is now under new management. I am not associated with the site or its operators and am not responsible for its current content.",
    stack: ["Python", "SQLite/FTS5", "Datasette", "OCR", "NLP", "LLM workflows"],
    links: [
      { label: "epstein-data.com (no longer affiliated)", href: "https://epstein-data.com/" },
      { label: "Data exports (my archive)", href: "https://github.com/rhowardstone/Epstein-research-data" },
    ],
    accent: "ink",
    badge: "Past project",
    wide: true,
    image: {
      src: "/shots/epstein-data.jpg",
      alt: "epstein-data.com as it appeared during my involvement: search across ~1.4M DOJ documents",
    },
  },
];

export const additionalProjects: Project[] = [
  {
    title: "pointcloud-atlas",
    eyebrow: "WebGL corpus exploration",
    description:
      "A dataset-agnostic deck.gl viewer for embedding clouds with binary buffers, lasso selection, filters, hover cards, thumbnails, and shareable state.",
    impact: "Runs in production at 1.3M+ points and 2.4M+ edges, without forcing each dataset into a bespoke UI.",
    stack: ["WebGL", "deck.gl", "JavaScript", "Binary data"],
    links: [{ label: "Repository", href: "https://github.com/rhowardstone/pointcloud-atlas" }],
    accent: "ink",
    image: {
      src: "/shots/pointcloud-atlas.png",
      alt: "pointcloud-atlas: a deck.gl viewer rendering a million-point embedding cloud",
    },
  },
  {
    title: "testScout",
    eyebrow: "AI-assisted software testing",
    description:
      "Natural-language, end-to-end web testing driven by AI vision. A Set-of-Marks approach targets stable element IDs instead of brittle CSS selectors, explores autonomously, and writes tests in plain English.",
    impact: "Every run keeps an audit trail: screenshots, prompts, decisions, network, and console logs.",
    stack: ["Python", "Playwright", "Vision models", "Set-of-Marks"],
    links: [
      { label: "testScout", href: "https://github.com/rhowardstone/testScout" },
      { label: "aTSR", href: "https://github.com/rhowardstone/aTSR" },
    ],
    accent: "green",
    image: {
      src: "/shots/testscout.png",
      alt: "testScout: natural-language, AI-vision end-to-end web testing with stable element IDs",
    },
  },
  {
    title: "qwen-local",
    eyebrow: "Local AI tooling",
    description:
      "One script to run Qwen3 locally with Ollama, a browser chat UI, and optional Claude Code integration through a local API endpoint.",
    impact: "Practical local-model setup for offline experimentation and lower-cost AI workflows.",
    stack: ["Shell", "Ollama", "HTML", "Local LLMs"],
    links: [{ label: "Repository", href: "https://github.com/rhowardstone/qwen-local" }],
    accent: "rust",
    image: {
      src: "/shots/qwen-local.jpg",
      alt: "qwen-local's browser chat UI running Qwen3 against a local Ollama endpoint",
    },
  },
];

export const publications = [
  {
    title: "Cecal microbiome transplantation without antibiotic preconditioning standardizes murine microbiomes",
    venue: "Frontiers in Microbiology, 2025",
    href: "https://doi.org/10.3389/fmicb.2025.1632210",
  },
  {
    title: "MHASS: Microbiome HiFi Amplicon Sequencing Simulator",
    venue: "Bioinformatics, 2025",
    href: "https://doi.org/10.1093/bioinformatics/btaf656",
  },
  {
    title: "AmpliconHunter: A Scalable Tool for PCR Amplicon Prediction from Microbiome Samples",
    venue: "ICCABS / Springer LNCS, 2026",
    href: "https://doi.org/10.1007/978-3-032-02489-3_25",
  },
  {
    title: "AmpliconHunter2: a SIMD-Accelerated In-Silico PCR Engine",
    venue: "arXiv, 2025",
    href: "https://arxiv.org/abs/2511.00170",
  },
];

