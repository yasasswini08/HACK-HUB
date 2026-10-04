import { ExternalLink, Globe, User } from "lucide-react";
import { cn } from "@/lib/utils";
import yasasswini from "@/assets/yasasswini.png";

const pastelAccents = [
  "bg-[var(--hackhub-orange-soft)]",
  "bg-[var(--hackhub-blue-soft)]",
  "bg-[var(--hackhub-yellow-soft)]",
  "bg-[var(--hackhub-green-soft)]",
];

const team: {
  name: string;
  role: string;
  description: string;
  image?: string;
  social: { github: string; linkedin: string };
}[] = [
  {
    name: "YASASSWINI IDIMUKKALA ",
    role: "FRONTEND DEVELOPER",
    description: "Building the future of hackathon management with AI-powered tools.",
    image:yasasswini,
    social: { github: "#", linkedin: "#" },
  },
  {
    name: "Priya Sharma",
    role: "Lead Engineer",
    description: "Architecting the platform's core infrastructure and AI evaluation engine.",
    social: { github: "#", linkedin: "#" },
  },
  {
    name: "Marcus Johnson",
    role: "Product Designer",
    description: "Crafting intuitive experiences for organizers, judges, and student teams.",
    social: { github: "#", linkedin: "#" },
  },
  {
    name: "Yuki Tanaka",
    role: "AI/ML Engineer",
    description: "Developing the team formation and automated evaluation algorithms.",
    social: { github: "#", linkedin: "#" },
  },
];

export function TeamSection() {
  return (
    <section id="team" className="relative z-10 py-24 bg-[var(--hackhub-cream)]">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-2xl text-center mb-16">
          <span className="text-sm font-bold text-[var(--hackhub-orange)] tracking-wide uppercase">
            The Team
          </span>
          <h2 className="mt-3 text-3xl font-bold tracking-tight text-[var(--hackhub-ink)] sm:text-4xl font-[var(--font-display)]">
            Built by builders
          </h2>
          <p className="mt-4 text-[var(--hackhub-ink-muted)]">
            The people behind the platform.
          </p>
        </div>

        <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
          {team.map((member, index) => (
            <div
              key={member.name}
              className="group relative bg-[var(--hackhub-white)] border-3 border-[var(--hackhub-ink)] rounded-[24px] shadow-[0_6px_0_var(--hackhub-ink)] p-6 transition-all duration-200 hover:-translate-y-[5px] hover:shadow-[0_10px_0_var(--hackhub-ink)]"
            >
              {/* Photo circle with pastel accent behind */}
              <div className="mb-5 flex justify-center">
                <div className="relative">
                  {/* Pastel accent behind photo */}
                  <div
                    className={cn(
                      "absolute -inset-2 rounded-full transition-transform duration-200 group-hover:scale-105",
                      pastelAccents[index % pastelAccents.length]
                    )}
                  />
                  {/* Photo circle */}
                  <div className="relative h-[140px] w-[140px] rounded-full border-4 border-[var(--hackhub-ink)] shadow-[0_6px_0_var(--hackhub-ink)] bg-[var(--hackhub-cream)] flex items-center justify-center overflow-hidden transition-transform duration-200 group-hover:scale-[1.04] group-hover:rotate-1">
                    {member.image ? (
                      <img
                        src={member.image}
                        alt={member.name}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <User className="h-12 w-12 text-[var(--hackhub-ink-muted)]" />
                    )}
                  </div>
                </div>
              </div>

              <h3 className="text-base font-bold text-[var(--hackhub-ink)] text-center">{member.name}</h3>
              <p className="mt-0.5 text-sm font-bold text-[var(--hackhub-orange)] text-center">
                {member.role}
              </p>
              <p className="mt-3 text-sm text-[var(--hackhub-ink-muted)] leading-relaxed text-center">
                {member.description}
              </p>

              {/* Social Links */}
              <div className="mt-4 flex items-center justify-center gap-3">
                <a
                  href={member.social.github}
                  className="text-[var(--hackhub-ink-muted)] hover:text-[var(--hackhub-orange)] transition-colors"
                  aria-label={`${member.name}'s GitHub`}
                >
                  <ExternalLink className="h-4 w-4" />
                </a>
                <a
                  href={member.social.linkedin}
                  className="text-[var(--hackhub-ink-muted)] hover:text-[var(--hackhub-orange)] transition-colors"
                  aria-label={`${member.name}'s LinkedIn`}
                >
                  <Globe className="h-4 w-4" />
                </a>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
