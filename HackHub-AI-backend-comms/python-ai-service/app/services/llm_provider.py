import os
import json
import logging
import httpx
from typing import Dict, Any, Optional
from app.core.config import settings

logger = logging.getLogger("hackhub.llm")

class LLMProvider:
    """
    Unified LLM provider interface.
    Supports Google Gemini, xAI Grok, OpenAI, Groq, Anthropic.
    Falls back gracefully to built-in NLP heuristics when external keys are not provided.
    """
    
    def __init__(self):
        self.gemini_key = settings.GEMINI_API_KEY or os.getenv("GEMINI_API_KEY")
        self.openai_key = settings.OPENAI_API_KEY or os.getenv("OPENAI_API_KEY")
        self.groq_key = settings.GROQ_API_KEY or os.getenv("GROQ_API_KEY")
        self.anthropic_key = settings.ANTHROPIC_API_KEY or os.getenv("ANTHROPIC_API_KEY")
        self.grok_key = settings.GROK_API_KEY or settings.XAI_API_KEY or os.getenv("GROK_API_KEY") or os.getenv("XAI_API_KEY")
        self.gemini_model = getattr(settings, "GEMINI_MODEL", "gemini-flash-latest") or "gemini-flash-latest"

    async def generate_completion(self, system_prompt: str, user_prompt: str, json_mode: bool = True) -> Optional[Dict[str, Any]]:
        """
        Attempts to call available LLM API providers in order of preference.
        Returns parsed JSON dict if json_mode is True, else raw response dict.
        """
        # 1. Try Gemini if configured
        if self.gemini_key:
            try:
                res = await self._call_gemini(system_prompt, user_prompt, json_mode)
                if res:
                    return res
            except Exception as e:
                logger.warning(f"Gemini call failed: {e}")

        # 2. Try Grok (xAI) if configured
        if self.grok_key:
            try:
                res = await self._call_grok(system_prompt, user_prompt, json_mode)
                if res:
                    return res
            except Exception as e:
                logger.warning(f"Grok call failed: {e}")

        # 3. Try OpenAI if configured
        if self.openai_key:
            try:
                res = await self._call_openai(system_prompt, user_prompt, json_mode)
                if res:
                    return res
            except Exception as e:
                logger.warning(f"OpenAI call failed: {e}")

        # 4. Try Groq if configured
        if self.groq_key:
            try:
                res = await self._call_groq(system_prompt, user_prompt, json_mode)
                if res:
                    return res
            except Exception as e:
                logger.warning(f"Groq call failed: {e}")

        return None

        models_to_try = [self.gemini_model, "gemini-3.1-flash-lite", "gemini-3.8-flash", "gemini-flash-latest"]
        seen = set()
        unique_models = [m for m in models_to_try if not (m in seen or seen.add(m))]

        prompt_text = f"System: {system_prompt}\n\nUser: {user_prompt}"
        if json_mode:
            prompt_text += "\n\nReturn strictly valid JSON only. Do not wrap in markdown code blocks."
            
        payload = {
            "contents": [{"parts": [{"text": prompt_text}]}],
            "generationConfig": {"temperature": 0.2}
        }
        headers = {"Content-Type": "application/json"}

        async with httpx.AsyncClient(timeout=20.0) as client:
            for m in unique_models:
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{m}:generateContent?key={self.gemini_key}"
                try:
                    resp = await client.post(url, headers=headers, json=payload)
                    if resp.status_code == 200:
                        data = resp.json()
                        text = data["candidates"][0]["content"]["parts"][0]["text"]
                        if json_mode:
                            cleaned = text.strip()
                            if cleaned.startswith("```json"):
                                cleaned = cleaned[7:]
                            if cleaned.startswith("```"):
                                cleaned = cleaned[3:]
                            if cleaned.endswith("```"):
                                cleaned = cleaned[:-3]
                            return json.loads(cleaned.strip())
                        return {"text": text}
                    elif resp.status_code in (404, 503):
                        logger.warning(f"Gemini model {m} returned {resp.status_code}, trying fallback...")
                        continue
                except Exception as ex:
                    logger.warning(f"Gemini error with model {m}: {ex}")
                    continue
        return None

    async def _call_grok(self, system_prompt: str, user_prompt: str, json_mode: bool) -> Optional[Dict[str, Any]]:
        url = "https://api.x.ai/v1/chat/completions"
        headers = {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {self.grok_key}"
        }
        payload = {
            "model": "grok-2-latest",
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt}
            ],
            "temperature": 0.2
        }
        if json_mode:
            payload["response_format"] = {"type": "json_object"}

        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.post(url, headers=headers, json=payload)
            if resp.status_code == 200:
                data = resp.json()
                content = data["choices"][0]["message"]["content"]
                return json.loads(content) if json_mode else {"text": content}
            else:
                logger.warning(f"Grok API returned status {resp.status_code}: {resp.text[:200]}")
        return None

    async def _call_openai(self, system_prompt: str, user_prompt: str, json_mode: bool) -> Optional[Dict[str, Any]]:
        url = "https://api.openai.com/v1/chat/completions"
        headers = {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {self.openai_key}"
        }
        payload = {
            "model": "gpt-4o-mini",
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt}
            ],
            "temperature": 0.2
        }
        if json_mode:
            payload["response_format"] = {"type": "json_object"}
            
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(url, headers=headers, json=payload)
            if resp.status_code == 200:
                data = resp.json()
                content = data["choices"][0]["message"]["content"]
                return json.loads(content) if json_mode else {"text": content}
        return None

    async def _call_groq(self, system_prompt: str, user_prompt: str, json_mode: bool) -> Optional[Dict[str, Any]]:
        url = "https://api.groq.com/openai/v1/chat/completions"
        headers = {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {self.groq_key}"
        }
        payload = {
            "model": "llama-3.1-8b-instant",
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt}
            ],
            "temperature": 0.2
        }
        if json_mode:
            payload["response_format"] = {"type": "json_object"}
            
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(url, headers=headers, json=payload)
            if resp.status_code == 200:
                data = resp.json()
                content = data["choices"][0]["message"]["content"]
                return json.loads(content) if json_mode else {"text": content}
        return None

llm_provider = LLMProvider()
