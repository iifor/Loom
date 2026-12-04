import { useEffect, useState, type ComponentType } from 'react';
import { Alert, Button, Spin } from 'antd';

export function loadPanel<Props extends object>(load: () => Promise<ComponentType<Props>>) {
  let cached: ComponentType<Props> | undefined;
  return function DeferredPanel(props: Props) {
    const [Panel, setPanel] = useState(() => cached);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
      if (Panel || failed) return;
      let mounted = true;
      load().then(component => {
        cached = component;
        if (mounted) setPanel(() => component);
      }, () => { if (mounted) setFailed(true); });
      return () => { mounted = false; };
    }, [Panel, failed]);
    if (Panel) return <Panel {...props} />;
    if (failed) return <Alert type="error" showIcon title="页面加载失败"
      action={<Button onClick={() => setFailed(false)}>重试</Button>} />;
    return <Spin aria-label="正在加载页面" />;
  };
}
