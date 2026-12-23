import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { githubApi } from "@/api/github";

const FULL_GITHUB_REPO_RE =
  /^https?:\/\/(?:www\.)?github\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+(?:\/.*)?$/i;

export function useGithubAnalysis(url: string | undefined) {
  const trimmed = String(url || "").trim();
  const [debouncedUrl, setDebouncedUrl] = useState(trimmed);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedUrl(trimmed);
    }, 500);
    return () => clearTimeout(timer);
  }, [trimmed]);

  const isCompleteRepoUrl = FULL_GITHUB_REPO_RE.test(debouncedUrl);

  return useQuery({
    queryKey: ["github-analysis", debouncedUrl],
    queryFn: () => githubApi.analyze(debouncedUrl),
    enabled: isCompleteRepoUrl,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
}
