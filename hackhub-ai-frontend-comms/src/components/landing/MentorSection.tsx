import { cn } from "@/lib/utils";

const mentors = [
  {
    name: "Dr. Sarah Chen",
    designation: "AI Research Lead",
    bio: "Leading AI research initiatives and mentoring hackathon teams on machine learning best practices.",
    expertise: ["Machine Learning", "NLP", "Computer Vision"],
    image: null, // placeholder
  },
  {
    name: "Raj Patel",
    designation: "Senior Full-Stack Engineer",
    bio: "Building scalable web applications and guiding teams through modern development workflows.",
    expertise: ["React", "Node.js", "System Design"],
    image: null,
  },
  {
    name: "Emily Watson",
    designation: "UX Design Director",
    bio: "Crafting user-centered design solutions and coaching teams on design thinking methodology.",
    expertise: ["UX Design", "Prototyping", "User Research"],
    image: null,
  },
];

export function MentorSection() {
  return (
    <section id="mentors" className="relative z-10 py-24 bg-[var(--hackhub-white)]">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-2xl text-center mb-16">
          <span className="text-sm font-bold text-[var(--hackhub-orange)] tracking-wide uppercase">
            Expert Guidance
          </span>
          <h2 className="mt-3 text-3xl font-bold tracking-tight text-[var(--hackhub-ink)] sm:text-4xl font-[var(--font-display)]">
            Learn from the best
          </h2>
          <p className="mt-4 text-[var(--hackhub-ink-muted)]">
            Industry experts and experienced engineers mentoring teams throughout the hackathon journey.
          </p>
        </div>

        <div className="space-y-12 lg:space-y-16">
          {mentors.map((mentor, index) => (
            <div
              key={mentor.name}
              className={cn(
                "flex flex-col gap-8 lg:gap-12 items-center",
                index % 2 === 0 ? "lg:flex-row" : "lg:flex-row-reverse"
              )}
            >
              {/* Avatar — cartoon circle */}
              <div className="shrink-0 w-48 h-48 lg:w-56 lg:h-56 rounded-full bg-[var(--hackhub-cream)] border-4 border-[var(--hackhub-ink)] shadow-[0_6px_0_var(--hackhub-ink)] flex items-center justify-center">
                <span className="text-5xl font-bold text-[var(--hackhub-orange)]">
                  {mentor.name.split(" ").map(w => w[0]).join("")}
                </span>
              </div>

              {/* Info */}
              <div className="flex-1 text-center lg:text-left">
                <h3 className="text-xl font-bold text-[var(--hackhub-ink)]">{mentor.name}</h3>
                <p className="mt-1 text-sm font-bold text-[var(--hackhub-orange)]">
                  {mentor.designation}
                </p>
                <p className="mt-4 text-[var(--hackhub-ink-muted)] leading-relaxed max-w-lg">
                  {mentor.bio}
                </p>
                {/* Skill badges — cartoon pills */}
                <div className="mt-4 flex flex-wrap gap-2 justify-center lg:justify-start">
                  {mentor.expertise.map((skill) => (
                    <span
                      key={skill}
                      className="rounded-full border-2 border-[var(--hackhub-ink)] bg-[var(--hackhub-cream)] px-3 py-1 text-xs font-bold text-[var(--hackhub-ink)] shadow-[0_2px_0_var(--hackhub-ink)]"
                    >
                      {skill}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
