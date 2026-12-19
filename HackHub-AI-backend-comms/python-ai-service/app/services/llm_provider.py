import contextvars
import os
import json
import time
import logging
import httpx
from typing import Dict, Any, Optional
from app.core.config import settings

logger = logging.getLogger("hackhub.llm")

_last_llm_meta: contextvars.ContextVar[Optional[Dict[str, Any]]] = contextvars.ContextVar(
    "hackhub_last_llm_meta", default=None
)


class LLMProvider:
    """
    Unified LLM provider interface.
    Supports Google Gemini, xAI Grok, OpenAI, and Groq.
    Falls back gracefully to built-in NLP heuristics when external keys are not provided
    or when external calls fail/timeout. Uses ContextVar for concurrency-safe metadata.
    """

    def __init__(self):
        self._init_keys()

    def _init_keys(self):
        self.gemini_key = settings.GEMINI_API_KEY or os.getenv("GEMINI_API_KEY")
        self.openai_key = settings.OPENAI_API_KEY or os.getenv("OPENAI_API_KEY")
        self.groq_key = settings.GROQ_API_KEY or os.getenv("GROQ_API_KEY")
        self.grok_key = (
            settings.GROK_API_KEY or settings.XAI_API_KEY or
            os.getenv("GROK_API_KEY") or os.getenv("XAI_API_KEY")
        )
        self.gemini_model = getattr(settings, "GEMINI_MODEL", "gemini-flash-latest") or "gemini-flash-latest"

    def _set_meta(self, provider=None, model=None, error=None, latency_ms=0):
        _last_llm_meta.set({
            "provider": provider,
            "model": model,
            "error": error,
            "latency_ms": latency_ms,
        })

    @property
    def last_provider(self) -> Optional[str]:
        return (_last_llm_meta.get() or {}).get("provider")

    @last_provider.setter
    def last_provider(self, val):
        cur = dict(_last_llm_meta.get() or {})
        cur["provider"] = val
        _last_llm_meta.set(cur)

    @property
    def last_model(self) -> Optional[str]:
        return (_last_llm_meta.get() or {}).get("model")

    @last_model.setter
    def last_model(self, val):
        cur = dict(_last_llm_meta.get() or {})
        cur["model"] = val
        _last_llm_meta.set(cur)

    @property
    def last_error(self) -> Optional[str]:
        return (_last_llm_meta.get() or {}).get("error")

    @last_error.setter
    def last_error(self, val):
        cur = dict(_last_llm_meta.get() or {})
        cur["error"] = val
        _last_llm_meta.set(cur)

    @property
    def last_latency_ms(self) -> int:
        return int((_last_llm_meta.get() or {}).get("latency_ms") or 0)

    @last_latency_ms.setter
    def last_latency_ms(self, val):
        cur = dict(_last_llm_meta.get() or {})
        cur["latency_ms"] = val
        _last_llm_meta.set(cur)

    def get_last_metadata(self) -> Dict[str, Any]:
        """Return concurrency-safe diagnostic metadata regarding the calling task's latest LLM invocation."""
        cur = _last_llm_meta.get() or {}
        return {
            "provider": cur.get("provider"),
            "model": cur.get("model"),
            "error": cur.get("error"),
            "latency_ms": int(cur.get("latency_ms") or 0),
        }

    @staticmethod
    def _parse_json_dict(raw_text: Any) -> Optional[Dict[str, Any]]:
        if not isinstance(raw_text, str):
            return raw_text if isinstance(raw_text, dict) else None
        cleaned = raw_text.strip()
        if cleaned.startswith("```json"):
            cleaned = cleaned[7:]
        elif cleaned.startswith("```"):
            cleaned = cleaned[3:]
        if cleaned.endswith("```"):
            cleaned = cleaned[:-3]
        cleaned = cleaned.strip()
        if not cleaned.startswith("{") and "{" in cleaned:
            start_idx = cleaned.find("{")
            end_idx = cleaned.rfind("}")
            if start_idx != -1 and end_idx != -1 and end_idx > start_idx:
                cleaned = cleaned[start_idx:end_idx + 1]
        parsed = json.loads(cleaned)
        return parsed if isinstance(parsed, dict) else None

    async def generate_completion(
        self, system_prompt: str, user_prompt: str, json_mode: bool = True
    ) -> Optional[Dict[str, Any]]:
        """
        Attempts to call available LLM API providers in order of preference:
        1. Gemini (primary)
        2. Grok / xAI
        3. OpenAI
        4. Groq

        Returns parsed JSON dict if json_mode is True, else raw response dict.
        Tracks provider, model, latency, and failure metadata.
        """
        t0 = time.time()
        self.last_provider = None
        self.last_model = None
        self.last_error = None

        # 1. Try Gemini if configured
        if self.gemini_key:
            try:
                res = await self._call_gemini(system_prompt, user_prompt, json_mode)
                if res:
                    self.last_provider = "gemini"
                    self.last_error = None
                    self.last_latency_ms = int((time.time() - t0) * 1000)
                    return res
            except Exception as e:
                self.last_error = f"Gemini error: {str(e)}"
                logger.warning(f"Gemini call failed: {e}")

        # 2. Try Grok (xAI) if configured
        if self.grok_key:
            try:
                res = await self._call_grok(system_prompt, user_prompt, json_mode)
                if res:
                    self.last_provider = "grok"
                    self.last_error = None
                    self.last_latency_ms = int((time.time() - t0) * 1000)
                    return res
            except Exception as e:
                self.last_error = f"Grok error: {str(e)}"
                logger.warning(f"Grok call failed: {e}")

        # 3. Try OpenAI if configured
        if self.openai_key:
            try:
                res = await self._call_openai(system_prompt, user_prompt, json_mode)
                if res:
                    self.last_provider = "openai"
                    self.last_error = None
                    self.last_latency_ms = int((time.time() - t0) * 1000)
                    return res
            except Exception as e:
                self.last_error = f"OpenAI error: {str(e)}"
                logger.warning(f"OpenAI call failed: {e}")

        # 4. Try Groq if configured
        if self.groq_key:
            try:
                res = await self._call_groq(system_prompt, user_prompt, json_mode)
                if res:
                    self.last_provider = "groq"
                    self.last_error = None
                    self.last_latency_ms = int((time.time() - t0) * 1000)
                    return res
            except Exception as e:
                self.last_error = f"Groq error: {str(e)}"
                logger.warning(f"Groq call failed: {e}")

        self.last_latency_ms = int((time.time() - t0) * 1000)
        return None

    async def _call_gemini(
        self, system_prompt: str, user_prompt: str, json_mode: bool
    ) -> Optional[Dict[str, Any]]:
        models_to_try = [
            self.gemini_model,
            "gemini-2.5-flash",
            "gemini-2.0-flash",
            "gemini-1.5-flash",
            "gemini-flash-latest",
        ]
        seen = set()
        unique_models = [m for m in models_to_try if m and not (m in seen or seen.add(m))]

        prompt_text = f"System: {system_prompt}\n\nUser: {user_prompt}"
        if json_mode:
            prompt_text += "\n\nReturn strictly valid JSON only. Do not wrap in markdown code blocks."

        generation_config = {"temperature": 0.2}
        if json_mode:
            generation_config["responseMimeType"] = "application/json"

        payload = {
            "contents": [{"parts": [{"text": prompt_text}]}],
            "generationConfig": generation_config,
        }
        # Pass API key in header instead of URL query parameter to avoid leaking key in logs/proxies
        headers = {
            "Content-Type": "application/json",
            "x-goog-api-key": self.gemini_key,
        }

        async with httpx.AsyncClient(timeout=25.0) as client:
            for m in unique_models:
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{m}:generateContent"
                try:
                    resp = await client.post(url, headers=headers, json=payload)
                    if resp.status_code == 200:
                        data = resp.json()
                        candidates = data.get("candidates", [])
                        if not candidates:
                            continue
                        parts = candidates[0].get("content", {}).get("parts", [])
                        if not parts:
                            continue
                        text = parts[0].get("text", "")
                        if json_mode:
                            parsed = self._parse_json_dict(text)
                            if parsed is None:
                                self.last_error = f"Gemini model {m}: returned non-object JSON"
                                continue
                            self.last_model = m
                            return parsed
                        self.last_model = m
                        return {"text": text}
                    elif resp.status_code in (401, 403, 429):
                        self.last_error = f"Gemini HTTP {resp.status_code}"
                        logger.warning(f"Gemini auth/rate error {resp.status_code}, skipping remaining Gemini models.")
                        break
                    elif resp.status_code in (400, 404, 503):
                        self.last_error = f"Gemini model {m} HTTP {resp.status_code}"
                        logger.warning(f"Gemini model {m} returned {resp.status_code}, trying next model...")
                        continue
                    else:
                        self.last_error = f"Gemini model {m} HTTP {resp.status_code}"
                except (httpx.ConnectError, httpx.TimeoutException) as net_ex:
                    logger.warning(f"Gemini network unreachable ({net_ex}), skipping remaining Gemini models.")
                    self.last_error = f"Gemini network: {str(net_ex)}"
                    break
                except Exception as ex:
                    logger.warning(f"Gemini error with model {m}: {ex}")
                    self.last_error = f"Gemini model {m}: {str(ex)}"
                    continue
        return None

    async def _call_grok(
        self, system_prompt: str, user_prompt: str, json_mode: bool
    ) -> Optional[Dict[str, Any]]:
        url = "https://api.x.ai/v1/chat/completions"
        headers = {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {self.grok_key}",
        }
        payload = {
            "model": "grok-2-latest",
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            "temperature": 0.2,
        }
        if json_mode:
            payload["response_format"] = {"type": "json_object"}

        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.post(url, headers=headers, json=payload)
            if resp.status_code == 200:
                data = resp.json()
                choices = data.get("choices") or []
                if not choices:
                    self.last_error = "Grok empty choices"
                    return None
                content = choices[0].get("message", {}).get("content", "")
                if json_mode:
                    parsed = self._parse_json_dict(content)
                    if parsed is None:
                        self.last_error = "Grok returned non-object JSON"
                        return None
                    self.last_model = "grok-2-latest"
                    return parsed
                self.last_model = "grok-2-latest"
                return {"text": content}
            else:
                self.last_error = f"Grok HTTP {resp.status_code}"
                logger.warning(f"Grok API returned status {resp.status_code}: {resp.text[:200]}")
        return None

    async def _call_openai(
        self, system_prompt: str, user_prompt: str, json_mode: bool
    ) -> Optional[Dict[str, Any]]:
        url = "https://api.openai.com/v1/chat/completions"
        headers = {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {self.openai_key}",
        }
        payload = {
            "model": "gpt-4o-mini",
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            "temperature": 0.2,
        }
        if json_mode:
            payload["response_format"] = {"type": "json_object"}

        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(url, headers=headers, json=payload)
            if resp.status_code == 200:
                data = resp.json()
                choices = data.get("choices") or []
                if not choices:
                    self.last_error = "OpenAI empty choices"
                    return None
                content = choices[0].get("message", {}).get("content", "")
                if json_mode:
                    parsed = self._parse_json_dict(content)
                    if parsed is None:
                        self.last_error = "OpenAI returned non-object JSON"
                        return None
                    self.last_model = "gpt-4o-mini"
                    return parsed
                self.last_model = "gpt-4o-mini"
                return {"text": content}
            else:
                self.last_error = f"OpenAI HTTP {resp.status_code}"
                logger.warning(f"OpenAI API returned status {resp.status_code}")
        return None

    async def _call_groq(
        self, system_prompt: str, user_prompt: str, json_mode: bool
    ) -> Optional[Dict[str, Any]]:
        url = "https://api.groq.com/openai/v1/chat/completions"
        headers = {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {self.groq_key}",
        }
        payload = {
            "model": "llama-3.1-8b-instant",
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            "temperature": 0.2,
        }
        if json_mode:
            payload["response_format"] = {"type": "json_object"}

        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(url, headers=headers, json=payload)
            if resp.status_code == 200:
                data = resp.json()
                choices = data.get("choices") or []
                if not choices:
                    self.last_error = "Groq empty choices"
                    return None
                content = choices[0].get("message", {}).get("content", "")
                if json_mode:
                    parsed = self._parse_json_dict(content)
                    if parsed is None:
                        self.last_error = "Groq returned non-object JSON"
                        return None
                    self.last_model = "llama-3.1-8b-instant"
                    return parsed
                self.last_model = "llama-3.1-8b-instant"
                return {"text": content}
            else:
                self.last_error = f"Groq HTTP {resp.status_code}"
                logger.warning(f"Groq API returned status {resp.status_code}")
        return None


llm_provider = LLMProvider()
