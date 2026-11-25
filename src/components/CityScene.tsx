import photo from '../assets/design/koeln-deutz-night.webp';
import photoSmall from '../assets/design/koeln-deutz-night-960.webp';

export type SnowState = 'now' | 'soon' | 'none';

interface SceneProps {
  /** Schnee jetzt oder bald: dezenter Raureif am Rand, bei Schneefall fallende Flocken. */
  snow?: SnowState;
}

/**
 * Hintergrund: Köln-Deutz bei Nacht als Rasterbild (WebP, Original: koeln-deutz-night.png).
 * Rein dekorativ – alle Informationen stehen als Text im Vordergrund.
 */
export function CityScene({ snow = 'none' }: SceneProps) {
  return (
    <div className="city" data-snow={snow} aria-hidden="true">
      <img
        className="city-photo"
        src={photo}
        srcSet={`${photoSmall} 960w, ${photo} 1672w`}
        sizes="(max-width: 780px) 100vw, 67vw"
        width={1672}
        height={941}
        alt=""
        decoding="async"
        fetchPriority="high"
      />
      <div className="city-snow" />
      <div className="city-frost" />
    </div>
  );
}
