import './styles.css';
import { initMobileLogger } from './dovepress/mobileLogger';

initMobileLogger();
import { createRoot } from 'react-dom/client';
import App from './dovepress/App';

const container = document.getElementById('root');

if (!container) {
  throw new Error('DovePress mobile entry: #root element not found');
}

createRoot(container).render(<App />);