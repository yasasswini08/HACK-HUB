# =============================================
#  HackHub AI — Python Evaluation Agent
# =============================================
# A FastAPI service providing evidence-based AI
# evaluation for hackathon submissions.
#
# Architecture:
#   Frontend → Node.js Backend → This Service → Results back to Node.js → DB
#
# This service is NEVER authoritative for:
#   - Authentication/authorization
#   - Official disqualification
#   - Payment processing
#   - Round management
#
# It IS responsible for:
#   - Semantic problem-solution alignment analysis
#   - Code similarity / originality analysis
#   - Repository analysis
#   - Structured scoring with evidence
#   - ML model evaluation
# =============================================
