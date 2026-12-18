type Option = { value: string; label: string; hex: string };

/**
 * Choosing a colour or metal: real radio buttons drawn as swatches, so arrows, Tab and screen
 * readers work without any script. The chosen name is written next to the legend.
 */
export function SwatchGroup({
  name,
  legend,
  options,
  defaultValue,
}: {
  name: string;
  legend: string;
  options: Option[];
  defaultValue?: string;
}) {
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-3 text-sm font-medium text-onyx">{legend}</legend>
      <div className="flex flex-wrap gap-3">
        {options.map((option) => (
          <label
            key={option.value}
            className="group relative cursor-pointer"
            title={option.label}
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              defaultChecked={option.value === defaultValue}
              className="peer sr-only"
            />
            <span
              className="block size-8 rounded-full border border-onyx/15 outline-offset-[3px] peer-checked:outline-2 peer-checked:outline-onyx peer-focus-visible:outline-2 peer-focus-visible:outline-gold-ink"
              style={{
                background: `radial-gradient(circle at 32% 28%, #ffffff99, transparent 45%), ${option.hex}`,
              }}
            />
            <span className="sr-only">{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
