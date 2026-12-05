package net.ooder.vfs.right;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

public class RightTest {

	private static final Logger log = LoggerFactory.getLogger(RightTest.class);

	/**
	 * @param args
	 */
	public static void main(String[] args) {
		// TODO Auto-generated method stub
		int v=0;
		for(RightValue rightValue:RightDefine.multi){
			v |= rightValue.getRightV();
		}

		int t = RightValue.addRight(v, new int[]{RightValue.fullcontrol.getRightV()});

		log.info("{}", t&v);

	}

}
