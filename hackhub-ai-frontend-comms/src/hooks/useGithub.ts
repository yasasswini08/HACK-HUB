import { useQuery } from "@tanstack/react-query";
import { githubApi } from "@/api/github";

export function useGithubAnalysis(url: string | undefined) {
  return useQuery({
    queryKey: ["github-analysis", url],
    queryFn: () => githubApi.analyze(url!),
    enabled: !!url && url.includes("github.com"),
    staleTime: 5 * 60 * 1000, // Cache for 5 minutes
    retry: 1,
  });
}
