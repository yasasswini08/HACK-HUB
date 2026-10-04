import pytest
from app.services.code_similarity import code_similarity_engine
from app.utils.file_filters import should_process_file

def test_file_filter_exclusions():
    assert should_process_file("src/app/index.js", 1000) is True
    assert should_process_file("node_modules/express/index.js", 1000) is False
    assert should_process_file(".git/config", 500) is False
    assert should_process_file("build/bundle.min.js", 1000) is False
    assert should_process_file("dist/index.html", 1000) is False
    assert should_process_file("large_data.bin", 500) is False

def test_similarity_matching():
    sample_code = """
    function computeOptimalRoute(graph, startNode, endNode) {
        let visited = new Set();
        let queue = [[startNode, [startNode]]];
        while (queue.length > 0) {
            let [curr, path] = queue.shift();
            if (curr === endNode) return path;
            for (let neighbor of graph[curr] || []) {
                if (!visited.has(neighbor)) {
                    visited.add(neighbor);
                    queue.push([neighbor, [...path, neighbor]]);
                }
            }
        }
        return null;
    }
    """
    
    cand_files = [{"path": "src/algorithms/routing.js", "content": sample_code}]
    
    # Identical code in another team's repo
    corpus = [{
        "teamId": "team-clone",
        "teamName": "Team Clone",
        "files": [{"path": "backend/route_solver.js", "content": sample_code}]
    }]
    
    matches, max_sim, avg_sim = code_similarity_engine.compare_submission_against_corpus(cand_files, corpus)
    assert len(matches) > 0
    assert max_sim >= 75.0
    assert matches[0].matchedFile == "backend/route_solver.js"
