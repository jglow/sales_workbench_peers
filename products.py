"""What this copy of the Workbench sells: the product chips, starter solution plays and the product wording in
the AI guides.

  TS_PRODUCTS   tanzu (default: Tanzu and TrueSource, Jeff's set) or vcf (VMware Cloud Foundation and add-ons)

The pages get the active set from /api/products.js; the MCP tools and the ROM-to-pipeline sync read it here.
Changing the set on a copy that already has accounts keeps their old product flags hidden, not deleted.
"""
import json
import os
import re

SETS = {
    "tanzu": {
        "name": "Tanzu",
        "products": [
            {"key": "spring", "short": "TSSE", "label": "TrueSource Spring Enterprise"},
            {"key": "ta", "short": "TSTA", "label": "TrueSource Trusted Artifacts"},
            {"key": "ds", "short": "TSDS", "label": "TrueSource Data Services"},
            {"key": "vks", "short": "VKS", "label": "vSphere Kubernetes Service"},
            {"key": "vdf", "short": "VDF", "label": "vDefend"},
            {"key": "tp", "short": "TP", "label": "Tanzu Platform"},
            {"key": "tdi", "short": "TDI", "label": "Tanzu Data Intelligence"},
            {"key": "am", "short": "AM", "label": "AgentMinder"},
            {"key": "ps", "short": "PS", "label": "Professional Services"},
        ],
        "plays": [
            {"id": "pl_spring", "name": "TrueSource Spring & Trusted Artifacts", "short": "Spring/TA", "platform": "", "products": ["spring", "ta"]},
            {"id": "pl_data", "name": "OSS Data", "short": "OSS Data", "platform": "TrueSource Data", "products": ["ds"]},
            {"id": "pl_agent", "name": "Agent Platform", "short": "Agent", "platform": "Tanzu Platform", "products": ["tp"]},
            {"id": "pl_aidata", "name": "AI Data Layer", "short": "AI Data", "platform": "Tanzu Platform", "products": ["tp"]},
            {"id": "pl_lake", "name": "Data Lakehouse", "short": "Lakehouse", "platform": "Tanzu Data Intelligence", "products": ["tdi"]},
        ],
    },
    "vcf": {
        "name": "VCF",
        "products": [
            {"key": "vcf", "short": "VCF", "label": "VMware Cloud Foundation"},
            {"key": "vvf", "short": "VVF", "label": "VMware vSphere Foundation"},
            {"key": "vsan", "short": "vSAN", "label": "vSAN capacity"},
            {"key": "vks", "short": "VKS", "label": "vSphere Kubernetes Service"},
            {"key": "vdf", "short": "VDF", "label": "vDefend"},
            {"key": "avi", "short": "AVI", "label": "Avi Load Balancer"},
            {"key": "pai", "short": "PAI", "label": "Private AI"},
            {"key": "dsm", "short": "DSM", "label": "Data Services Manager"},
            {"key": "vlr", "short": "VLR", "label": "Live Recovery"},
            {"key": "tp", "short": "TP", "label": "Tanzu Platform"},
            {"key": "ps", "short": "PS", "label": "Professional Services"},
        ],
        "plays": [
            {"id": "pl_renew", "name": "VCF Renewal & Expansion", "short": "Renewal", "platform": "VCF", "products": ["vcf", "vvf", "vsan"]},
            {"id": "pl_sec", "name": "Lateral Security", "short": "Security", "platform": "VCF", "products": ["vdf"]},
            {"id": "pl_k8s", "name": "Kubernetes on VCF", "short": "K8s", "platform": "VCF", "products": ["vks", "tp"]},
            {"id": "pl_ai", "name": "Private AI", "short": "AI", "platform": "VCF", "products": ["pai"]},
            {"id": "pl_data", "name": "Database as a Service", "short": "DBaaS", "platform": "VCF", "products": ["dsm"]},
            {"id": "pl_res", "name": "Cyber & Disaster Recovery", "short": "Recovery", "platform": "VCF", "products": ["vlr", "avi"]},
        ],
        # How the AI guides describe the portfolio (replaces the Tanzu wording below)
        "sentence": ("VMware Cloud Foundation (VCF: the private cloud platform, with vSAN, VCF Operations and VCF Automation), "
                     "VMware vSphere Foundation (VVF), vSAN capacity, vSphere Kubernetes Service (VKS, included in VCF), "
                     "vDefend (VDF: zero-trust lateral security for VCF), Avi Load Balancer (AVI), Private AI (PAI: private "
                     "models and GPUs on VCF), Data Services Manager (DSM: databases as a service on VCF), Live Recovery "
                     "(VLR: cyber and disaster recovery), Tanzu Platform (TP) and professional services (PS)"),
        "summary": ("VMware Cloud Foundation and its add-ons: vDefend (VDF), Avi, Private AI, Data Services Manager and "
                    "Live Recovery, Broadcom; VKS is included in VCF and tracked as adoption"),
        "summary_short": "VMware Cloud Foundation and its add-ons; Broadcom",
        "example": "e.g. 'VMware Cloud Foundation — 12,000 cores'",
    },
}

NAME = (os.environ.get("TS_PRODUCTS", "").strip().lower() or "tanzu")
if NAME not in SETS:
    raise SystemExit("TS_PRODUCTS must be one of: " + ", ".join(SETS))
ACTIVE = SETS[NAME]
PRODUCTS = ACTIVE["products"]
PLAYS = ACTIVE["plays"]
KEYS = tuple(p["key"] for p in PRODUCTS)
SHORTS = ", ".join(p["short"] for p in PRODUCTS)

# The Tanzu wording in mcp_server.py that localize() swaps for another set's.
_TANZU_SENTENCE = re.compile(r"VMware Tanzu Platform \(TP\), Tanzu Data Intelligence \(TDI\).*?professional services \(PS\)", re.S)
_TANZU_SUMMARY = ("TrueSource, Tanzu, VKS, vDefend (VDF) and AgentMinder AI-agent security products, Broadcom; VKS is included "
                  "in VCF and tracked as adoption; vDefend is a paid VCF security add-on")
_TANZU_SUMMARY_SHORT = "TrueSource, Tanzu, VKS, vDefend and AgentMinder; Broadcom"
_TANZU_SHORTS = "TSSE, TSTA, TSDS, VKS, VDF, TP, TDI, AM, PS"
_TANZU_EXAMPLE = "e.g. 'TrueSource Spring — 24,000 cores'"


def localize(text):
    """Put this copy's products where the Tanzu set is written into a guide or tool description. No-op for tanzu."""
    if NAME == "tanzu" or not isinstance(text, str):
        return text
    text = _TANZU_SENTENCE.sub(lambda m: ACTIVE["sentence"], text)
    return (text.replace(_TANZU_SUMMARY, ACTIVE["summary"]).replace(_TANZU_SUMMARY_SHORT, ACTIVE["summary_short"])
                .replace(_TANZU_SHORTS, SHORTS).replace(_TANZU_EXAMPLE, ACTIVE["example"]))


def localize_all(obj):
    if isinstance(obj, str):
        return localize(obj)
    if isinstance(obj, list):
        for i, v in enumerate(obj):
            obj[i] = localize_all(v)
    elif isinstance(obj, dict):
        for k, v in obj.items():
            if not callable(v):
                obj[k] = localize_all(v)
    return obj


def localize_seed(doc):
    """A new copy's empty pipeline for this set: its starter plays, no Tanzu product minimums in the slide footers."""
    if NAME == "tanzu":
        return doc
    s = doc.setdefault("settings", {})
    s["plays"] = [dict(p, products=list(p["products"])) for p in PLAYS]
    s["abvMinimums"] = {k: 0 for k in KEYS}
    for sec in s.get("sections") or []:
        sec["footer"] = re.sub(r"\s*\*ABV = sum of product minimums:.*$", "", sec.get("footer") or "")
    return doc


def script():
    """/api/products.js: sets window.TS_PRODUCTS and window.TS_PLAYS before the page scripts run."""
    return ("window.TS_PRODUCT_SET = %s;\nwindow.TS_PRODUCTS = %s;\nwindow.TS_PLAYS = %s;\n"
            % (json.dumps(NAME), json.dumps(PRODUCTS), json.dumps(PLAYS)))
