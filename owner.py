"""Who this copy of the Workbench belongs to.

Each seller runs their own copy; these settings put their name where Jeff's used to be hard-coded.
The defaults are Jeff's, so his copy behaves exactly as before with nothing set.

  TS_OWNER_NAME       first name, as diary entries and the tools refer to the owner   (default Jeff)
  TS_OWNER_FULL_NAME  full name, for campaign email signatures and research guides   (default Jeff Glenn)
  TS_TERRITORY        who the owner sells to, in the AI guides                        (default US federal agencies)
"""
import os

NAME = os.environ.get("TS_OWNER_NAME", "").strip() or "Jeff"
FULL_NAME = os.environ.get("TS_OWNER_FULL_NAME", "").strip() or ("Jeff Glenn" if NAME == "Jeff" else NAME)
TERRITORY = os.environ.get("TS_TERRITORY", "").strip() or "US federal agencies"
DEFAULT_TERRITORY = "US federal agencies"


def personalize(text):
    """Swap Jeff's name (and federal framing, when the territory differs) for this copy's owner."""
    if not isinstance(text, str):
        return text
    if FULL_NAME != "Jeff Glenn":
        text = text.replace("Jeff Glenn", FULL_NAME)
    if NAME != "Jeff":
        text = text.replace("Jeff", NAME)
    if TERRITORY != DEFAULT_TERRITORY:
        text = (text.replace(DEFAULT_TERRITORY, TERRITORY)
                    .replace("federal target-account", "target-account")
                    .replace("federal target accounts", "target accounts"))
    return text


def personalize_all(obj):
    """personalize() every string in nested lists/dicts (tool descriptions and schemas), in place where possible."""
    if isinstance(obj, str):
        return personalize(obj)
    if isinstance(obj, list):
        for i, v in enumerate(obj):
            obj[i] = personalize_all(v)
        return obj
    if isinstance(obj, dict):
        for k, v in obj.items():
            if not callable(v):
                obj[k] = personalize_all(v)
        return obj
    return obj
