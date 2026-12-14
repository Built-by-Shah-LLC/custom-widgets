import { render } from 'preact';
import { FormEmbed } from '../components/FormEmbed';
import type { BootstrapData } from '../lib/bootstrap';

type Props = { widgetId: string; apiOrigin?: string; bootstrap?: BootstrapData };
export type FormRenderer = (target: HTMLElement, props: Props) => () => void;
declare global { interface Window { __bbsFormRenderer?: FormRenderer } }
window.__bbsFormRenderer = (target, props) => {
  render(<FormEmbed {...props} />, target);
  return () => render(null, target);
};
