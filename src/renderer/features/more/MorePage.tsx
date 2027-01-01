import { ChevronRight } from "lucide-react";
import { featuresByCategory, type FeatureId } from "../../feature-registry";
import { useMessages } from "../../localization";
import "./more.css";

// Follows MacMoreView: every implemented feature, pinned or not, grouped by category. The Mac subtitle
// is left out because its shipped text says the features are offered "on Mac".
export function MorePage({ onOpen }: { onOpen: (id: FeatureId) => void }) {
  const messages = useMessages();
  return (
    <div className="more-page">
      {featuresByCategory().map(({ category, features }) => (
        <section key={category.id} className="more-section" aria-labelledby={`more-section-${category.id}`}>
          <h2 id={`more-section-${category.id}`}>{messages[category.label]}</h2>
          <ul>
            {features.map(({ id, label, Icon }) => (
              <li key={id}>
                <button type="button" onClick={() => onOpen(id)}>
                  <Icon size={19} aria-hidden="true" />
                  <span>{messages[label]}</span>
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
