/**
 * 동시 실행 상한이 있는 작업 큐. 학생이 지금 보고 있는 페이지(high)가 미리 번역
 * (low)보다 먼저 슬롯을 받는다.
 */
export class PriorityLimiter {
  private active = 0;
  private readonly high: (() => void)[] = [];
  private readonly low: (() => void)[] = [];

  constructor(private readonly limit: number) {}

  run<T>(priority: 'high' | 'low', task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = () => {
        this.active++;
        task()
          .then(resolve, reject)
          .finally(() => {
            this.active--;
            this.next();
          });
      };
      (priority === 'high' ? this.high : this.low).push(start);
      this.next();
    });
  }

  private next(): void {
    while (this.active < Math.max(1, this.limit)) {
      const start = this.high.shift() ?? this.low.shift();
      if (!start) return;
      start();
    }
  }
}
