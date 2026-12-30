import Decimal from "decimal.js";

const Number40 = Decimal.clone({precision:40, maxE:10000, minE:-10000});

// 仅接受数值和白名单运算符。幂右结合，单目负号优先级低于幂，百分号作用于前一个数值。
export function calculate(source) {
  if (source.length > 512) throw Error("公式过长");
  const formula = source.replace(/[（）＋－＊／％＾０-９．]/g, c => String.fromCharCode(c.charCodeAt(0)-65248))
    .replace(/[xX×]/g,"*").replace(/÷/g,"/").replace(/−/g,"-");
  const tokens = formula.match(/(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[^\s]/g) || [];
  let i = 0;
  function expression(min = 0) {
    const token = tokens[i++];
    let value;
    if (token === "(") {
      value = expression();
      if (tokens[i++] !== ")") throw Error("缺少右括号");
    } else if (token === "-" || token === "+") {
      value = expression(3);
      if (token === "-") value = value.neg();
    } else {
      if (!token || !/^[.\d]/.test(token) || token === ".") throw Error("请补全公式");
      value = new Number40(token);
      if (value.isZero() && /[1-9]/.test(token.split(/e/i)[0])) throw Error("数值超出范围");
    }
    for (;;) {
      const op = tokens[i];
      if (op === "%") { i++; value = value.div(100); continue; }
      const priority = {"+":1,"-":1,"*":2,"/":2,"^":3}[op];
      if (!priority || priority < min) break;
      i++;
      const right = expression(priority + (op === "^" ? 0 : 1));
      if (op === "/" && right.isZero()) throw Error("除数不能为 0");
      if (op === "^" && right.abs().gt(10000)) throw Error("指数过大");
      const result = value[{"+":"plus","-":"minus","*":"times","/":"div","^":"pow"}[op]](right);
      if (result.isZero() && !value.isZero() && !right.isZero() && "*/^".includes(op)) throw Error("数值超出范围");
      value = result;
    }
    if (!value.isFinite()) throw Error("结果超出范围或无实数解");
    return value;
  }
  const value = expression();
  if (i !== tokens.length) throw Error("请检查运算符或括号");
  return value.toString();
}
